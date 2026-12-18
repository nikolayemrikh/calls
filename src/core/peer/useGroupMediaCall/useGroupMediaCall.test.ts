import {
  CALL_RETRY_INTERVAL_MS,
  ICE_DISCONNECTED_TIMEOUT_MS,
  RECONNECT_DELAY_MS,
  RECREATE_INTERVAL_MS,
} from '@app/core/peer/constants';
import { getPeerId } from '@app/core/peer/getPeerId';
import { FakeMediaConnection, FakePeer } from '@app/core/peer/testing/fakePeerjs';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { useGroupMediaCall } from '.';

vi.mock('peerjs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('peerjs')>()),
  default: (await import('@app/core/peer/testing/fakePeerjs')).FakePeer,
}));

vi.mock('@sentry/react', () => ({ captureException: vi.fn() }));

const PAGE_PREFIX = 'test-party';
const CURRENT = 'bob';
const SMALLER_MEMBER = 'alice';
const LARGER_MEMBER = 'carol';
const OTHER_LARGER_MEMBER = 'dave';
const MEMBERS = [SMALLER_MEMBER, LARGER_MEMBER, OTHER_LARGER_MEMBER];

const peerIdOf = (username: string) => getPeerId(PAGE_PREFIX, username);

const renderGroupCall = (initialMembers: string[] = MEMBERS) => {
  const mediaStream = new MediaStream();
  return renderHook(
    ({ memberUsernames }) =>
      useGroupMediaCall({
        pagePrefix: PAGE_PREFIX,
        currentUsername: CURRENT,
        memberUsernames,
        mediaStream,
        isEnabled: true,
      }),
    { initialProps: { memberUsernames: initialMembers } }
  );
};

const advance = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

const emit = (target: { emit: (event: string, ...args: unknown[]) => void }, event: string, ...args: unknown[]) => {
  act(() => {
    target.emit(event, ...args);
  });
};

const openPeer = (peer: FakePeer) => {
  act(() => {
    peer.simulateOpen();
  });
};

const callsTo = (peer: FakePeer, username: string) => peer.calls.filter((call) => call.peer === peerIdOf(username));

const lastCallTo = (peer: FakePeer, username: string): FakeMediaConnection => {
  const calls = callsTo(peer, username);
  const call = calls[calls.length - 1];
  if (!call) throw new Error(`No call to ${username}`);
  return call;
};

const establish = (connection: FakeMediaConnection) => {
  connection.open = true;
  emit(connection, 'stream', new MediaStream());
};

const receiveCallFrom = (peer: FakePeer, username: string) => {
  const connection = new FakeMediaConnection(peerIdOf(username));
  emit(peer, 'call', connection);
  return connection;
};

const renderReadyGroupCall = (initialMembers: string[] = MEMBERS) => {
  const rendered = renderGroupCall(initialMembers);
  const peer = FakePeer.latest;
  openPeer(peer);
  return { ...rendered, peer };
};

describe('useGroupMediaCall', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakePeer.instances = [];
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  describe('when signaling becomes ready', () => {
    test('calls only the members whose names are greater than its own', () => {
      const { peer } = renderReadyGroupCall();

      expect(callsTo(peer, LARGER_MEMBER)).toHaveLength(1);
      expect(callsTo(peer, OTHER_LARGER_MEMBER)).toHaveLength(1);
      expect(callsTo(peer, SMALLER_MEMBER)).toHaveLength(0);
    });

    test('reports a member as connected once their stream arrives', () => {
      const { result, peer } = renderReadyGroupCall();

      establish(lastCallTo(peer, LARGER_MEMBER));

      expect(Object.keys(result.current.remoteStreams)).toEqual([LARGER_MEMBER]);
    });
  });

  describe('when a member calls', () => {
    test('answers a member from the list', () => {
      const { result, peer } = renderReadyGroupCall();

      const connection = receiveCallFrom(peer, SMALLER_MEMBER);
      emit(connection, 'stream', new MediaStream());

      expect(connection.answer).toHaveBeenCalledTimes(1);
      expect(Object.keys(result.current.remoteStreams)).toEqual([SMALLER_MEMBER]);
    });

    test('rejects a caller who is not in the list', () => {
      const { result, peer } = renderReadyGroupCall();

      const connection = receiveCallFrom(peer, 'eve');

      expect(connection.answer).not.toHaveBeenCalled();
      expect(connection.isClosed).toBe(true);
      expect(result.current.remoteStreams).toEqual({});
    });

    test('a repeated call from the same member replaces the previous connection', () => {
      const { result, peer } = renderReadyGroupCall();
      const firstConnection = receiveCallFrom(peer, SMALLER_MEMBER);
      emit(firstConnection, 'stream', new MediaStream());

      const secondConnection = receiveCallFrom(peer, SMALLER_MEMBER);
      emit(secondConnection, 'stream', new MediaStream());
      emit(firstConnection, 'close');

      expect(firstConnection.isClosed).toBe(true);
      expect(secondConnection.isClosed).toBe(false);
      expect(Object.keys(result.current.remoteStreams)).toEqual([SMALLER_MEMBER]);
    });
  });

  describe('when a member is not on the server', () => {
    test('only that member is called again, without touching the others', () => {
      const { peer } = renderReadyGroupCall();
      const unavailableCall = lastCallTo(peer, LARGER_MEMBER);
      const pendingCall = lastCallTo(peer, OTHER_LARGER_MEMBER);

      emit(peer, 'error', {
        type: 'peer-unavailable',
        message: `Could not connect to peer ${peerIdOf(LARGER_MEMBER)}`,
      });
      advance(CALL_RETRY_INTERVAL_MS);

      expect(unavailableCall.isClosed).toBe(true);
      expect(callsTo(peer, LARGER_MEMBER)).toHaveLength(2);
      expect(pendingCall.isClosed).toBe(false);
      expect(callsTo(peer, OTHER_LARGER_MEMBER)).toHaveLength(1);
    });

    test('keeps calling for as long as the member is unavailable', () => {
      const { peer } = renderReadyGroupCall();

      for (let attempt = 2; attempt <= 20; attempt += 1) {
        emit(peer, 'error', {
          type: 'peer-unavailable',
          message: `Could not connect to peer ${peerIdOf(LARGER_MEMBER)}`,
        });
        advance(CALL_RETRY_INTERVAL_MS);
        expect(callsTo(peer, LARGER_MEMBER)).toHaveLength(attempt);
      }
    });
  });

  describe('when one member drops out', () => {
    test('the others stay connected and the dropped member is called again', () => {
      const { result, peer } = renderReadyGroupCall();
      const droppedCall = lastCallTo(peer, LARGER_MEMBER);
      const stableCall = lastCallTo(peer, OTHER_LARGER_MEMBER);
      establish(droppedCall);
      establish(stableCall);

      emit(droppedCall, 'iceStateChanged', 'disconnected');
      advance(ICE_DISCONNECTED_TIMEOUT_MS);

      expect(Object.keys(result.current.remoteStreams)).toEqual([OTHER_LARGER_MEMBER]);
      expect(stableCall.isClosed).toBe(false);

      advance(CALL_RETRY_INTERVAL_MS);
      expect(callsTo(peer, LARGER_MEMBER)).toHaveLength(2);
      expect(callsTo(peer, OTHER_LARGER_MEMBER)).toHaveLength(1);
    });
  });

  describe('when the member list changes', () => {
    test('a removed member is disconnected and no longer called', () => {
      const { result, peer, rerender } = renderReadyGroupCall();
      const removedCall = lastCallTo(peer, LARGER_MEMBER);
      establish(removedCall);

      rerender({ memberUsernames: [SMALLER_MEMBER, OTHER_LARGER_MEMBER] });
      advance(CALL_RETRY_INTERVAL_MS * 5);

      expect(removedCall.isClosed).toBe(true);
      expect(result.current.remoteStreams).toEqual({});
      expect(callsTo(peer, LARGER_MEMBER)).toHaveLength(1);
    });

    test('a removed member can no longer call in', () => {
      const { peer, rerender } = renderReadyGroupCall();

      rerender({ memberUsernames: [LARGER_MEMBER] });
      const connection = receiveCallFrom(peer, SMALLER_MEMBER);

      expect(connection.answer).not.toHaveBeenCalled();
      expect(connection.isClosed).toBe(true);
    });

    test('an added member is called without recreating the peer', () => {
      const { peer, rerender } = renderReadyGroupCall([SMALLER_MEMBER]);

      rerender({ memberUsernames: [SMALLER_MEMBER, LARGER_MEMBER] });
      advance(CALL_RETRY_INTERVAL_MS);

      expect(callsTo(peer, LARGER_MEMBER)).toHaveLength(1);
      expect(FakePeer.instances).toHaveLength(1);
    });
  });

  describe('when signaling drops during the party', () => {
    test('the peer reconnects and connected members stay connected', () => {
      const { result, peer } = renderReadyGroupCall();
      establish(lastCallTo(peer, LARGER_MEMBER));

      act(() => {
        peer.simulateSocketLoss();
      });
      advance(RECONNECT_DELAY_MS);

      expect(peer.reconnect).toHaveBeenCalledTimes(1);
      expect(Object.keys(result.current.remoteStreams)).toEqual([LARGER_MEMBER]);
    });
  });

  describe('when the peer is destroyed', () => {
    test('all connections are dropped and the recreated peer calls everyone again', () => {
      const { result, peer } = renderReadyGroupCall();
      establish(lastCallTo(peer, LARGER_MEMBER));

      act(() => {
        peer.destroy();
      });
      expect(result.current.remoteStreams).toEqual({});

      advance(RECREATE_INTERVAL_MS);
      const freshPeer = FakePeer.latest;
      openPeer(freshPeer);

      expect(freshPeer).not.toBe(peer);
      expect(callsTo(freshPeer, LARGER_MEMBER)).toHaveLength(1);
      expect(callsTo(freshPeer, OTHER_LARGER_MEMBER)).toHaveLength(1);
    });
  });
});
