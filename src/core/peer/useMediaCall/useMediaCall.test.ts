import { getPeerId } from '@app/core/peer/getPeerId';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { useMediaCall } from '.';
import {
  CALL_RETRY_INTERVAL_MS,
  CALL_TIMEOUT_MS,
  ICE_DISCONNECTED_TIMEOUT_MS,
  RECONNECT_DELAY_MS,
  RECREATE_INTERVAL_MS,
  SIGNALING_CHECK_TIMEOUT_MS,
  SIGNALING_READY_TIMEOUT_MS,
} from './constants';

const { FakePeer, FakeMediaConnection } = vi.hoisted(() => {
  type TListener = (...args: never[]) => void;

  class FakeEmitter {
    private listeners = new Map<string, TListener[]>();

    on(event: string, listener: TListener) {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
    }

    emit(event: string, ...args: unknown[]) {
      for (const listener of this.listeners.get(event) ?? []) Reflect.apply(listener, undefined, args);
    }
  }

  class FakeMediaConnection extends FakeEmitter {
    open = false;
    isClosed = false;
    answer = vi.fn(() => {
      this.open = true;
    });

    constructor(readonly peer: string) {
      super();
    }

    close() {
      this.isClosed = true;
      if (!this.open) return;
      this.open = false;
      this.emit('close');
    }
  }

  class FakeSocket extends FakeEmitter {
    send = vi.fn();
  }

  class FakePeer extends FakeEmitter {
    static instances: FakePeer[] = [];

    readonly socket = new FakeSocket();
    readonly calls: FakeMediaConnection[] = [];
    open = false;
    disconnected = false;
    destroyed = false;

    reconnect = vi.fn(() => {
      if (this.destroyed) throw new Error('destroyed');
      this.disconnected = false;
    });

    constructor(readonly id: string) {
      super();
      FakePeer.instances.push(this);
    }

    static get latest(): FakePeer {
      const peer = FakePeer.instances[FakePeer.instances.length - 1];
      if (!peer) throw new Error('No peer was created');
      return peer;
    }

    call(peerId: string) {
      const connection = new FakeMediaConnection(peerId);
      this.calls.push(connection);
      return connection;
    }

    get lastCall(): FakeMediaConnection {
      const connection = this.calls[this.calls.length - 1];
      if (!connection) throw new Error('No call was made');
      return connection;
    }

    simulateOpen() {
      this.open = true;
      this.disconnected = false;
      this.emit('open', this.id);
    }

    simulateSocketLoss() {
      this.open = false;
      this.disconnected = true;
      this.emit('disconnected', this.id);
    }

    disconnect() {
      if (this.disconnected) return;
      this.simulateSocketLoss();
    }

    destroy() {
      if (this.destroyed) return;
      this.disconnect();
      this.destroyed = true;
      this.emit('close');
    }
  }

  return { FakePeer, FakeMediaConnection };
});

vi.mock('peerjs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('peerjs')>()),
  default: FakePeer,
}));

vi.mock('@sentry/react', () => ({ captureException: vi.fn() }));

const PAGE_PREFIX = 'test-page';
const HOST = 'host';
const GUEST = 'guest';
const HOST_PEER_ID = getPeerId(PAGE_PREFIX, HOST);
const GUEST_PEER_ID = getPeerId(PAGE_PREFIX, GUEST);

type TRenderParams = {
  currentUsername: string;
  hostUsername?: string;
};

const renderMediaCall = ({ currentUsername, hostUsername = HOST }: TRenderParams) => {
  const onRemoteStream = vi.fn();
  const onRemoteStreamEnd = vi.fn();
  const mediaStream = new MediaStream();
  const rendered = renderHook(() =>
    useMediaCall({
      pagePrefix: PAGE_PREFIX,
      currentUsername,
      hostUsername,
      mediaStream,
      onRemoteStream,
      onRemoteStreamEnd,
    })
  );
  return { ...rendered, onRemoteStream, onRemoteStreamEnd };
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

const openPeer = (peer: InstanceType<typeof FakePeer>) => {
  act(() => {
    peer.simulateOpen();
  });
};

const renderGuestInCall = () => {
  const rendered = renderMediaCall({ currentUsername: GUEST });
  const peer = FakePeer.latest;
  openPeer(peer);
  const connection = peer.lastCall;
  connection.open = true;
  emit(connection, 'stream', new MediaStream());
  return { ...rendered, peer, connection };
};

describe('useMediaCall', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakePeer.instances = [];
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  describe('when the guest is ready to call', () => {
    test('calls the host and reports the remote peer when the stream arrives', () => {
      const { result, peer, connection, onRemoteStream } = renderGuestInCall();

      expect(peer.calls).toHaveLength(1);
      expect(connection.peer).toBe(HOST_PEER_ID);
      expect(result.current.remotePeerId).toBe(HOST_PEER_ID);
      expect(onRemoteStream).toHaveBeenCalledTimes(1);
    });

    test('does not call until signaling is ready', () => {
      renderMediaCall({ currentUsername: GUEST });

      advance(SIGNALING_READY_TIMEOUT_MS - 1);

      expect(FakePeer.latest.calls).toHaveLength(0);
    });
  });

  describe('when ICE briefly goes disconnected', () => {
    test('the call is kept if ICE recovers before the timeout', () => {
      const { result, peer, connection, onRemoteStreamEnd } = renderGuestInCall();

      emit(connection, 'iceStateChanged', 'disconnected');
      advance(ICE_DISCONNECTED_TIMEOUT_MS - 1);
      emit(connection, 'iceStateChanged', 'connected');
      advance(ICE_DISCONNECTED_TIMEOUT_MS * 3);

      expect(connection.isClosed).toBe(false);
      expect(result.current.remotePeerId).toBe(HOST_PEER_ID);
      expect(onRemoteStreamEnd).not.toHaveBeenCalled();
      expect(peer.calls).toHaveLength(1);
    });

    test('the call is dropped and the guest calls again if ICE does not recover', () => {
      const { result, peer, connection, onRemoteStreamEnd } = renderGuestInCall();

      emit(connection, 'iceStateChanged', 'disconnected');
      advance(ICE_DISCONNECTED_TIMEOUT_MS);

      expect(connection.isClosed).toBe(true);
      expect(result.current.remotePeerId).toBeNull();
      expect(onRemoteStreamEnd).toHaveBeenCalledTimes(1);

      advance(CALL_RETRY_INTERVAL_MS);
      expect(peer.calls).toHaveLength(2);
    });

    test('a repeated disconnected does not extend the timeout', () => {
      const { connection } = renderGuestInCall();

      emit(connection, 'iceStateChanged', 'disconnected');
      advance(ICE_DISCONNECTED_TIMEOUT_MS - 1);
      emit(connection, 'iceStateChanged', 'disconnected');
      advance(1);

      expect(connection.isClosed).toBe(true);
    });
  });

  describe('when the host does not answer the call', () => {
    test('the call is dropped by the timeout and the guest calls again', () => {
      renderMediaCall({ currentUsername: GUEST });
      const peer = FakePeer.latest;
      openPeer(peer);
      const firstCall = peer.lastCall;

      advance(CALL_TIMEOUT_MS - 1);
      expect(firstCall.isClosed).toBe(false);
      expect(peer.calls).toHaveLength(1);

      advance(1);
      expect(firstCall.isClosed).toBe(true);

      advance(CALL_RETRY_INTERVAL_MS);
      expect(peer.calls).toHaveLength(2);
    });
  });

  describe('when the host is not on the server yet', () => {
    test('a call that has not opened is dropped and the guest calls again', () => {
      renderMediaCall({ currentUsername: GUEST });
      const peer = FakePeer.latest;
      openPeer(peer);
      const firstCall = peer.lastCall;

      emit(peer, 'error', { type: 'peer-unavailable', message: 'Could not connect to peer' });
      expect(firstCall.isClosed).toBe(true);

      advance(CALL_RETRY_INTERVAL_MS);
      expect(peer.calls).toHaveLength(2);
    });

    test('an already open call is kept', () => {
      const { result, peer, connection } = renderGuestInCall();

      emit(peer, 'error', { type: 'peer-unavailable', message: 'Could not connect to peer' });
      advance(CALL_RETRY_INTERVAL_MS * 3);

      expect(connection.isClosed).toBe(false);
      expect(result.current.remotePeerId).toBe(HOST_PEER_ID);
      expect(peer.calls).toHaveLength(1);
    });
  });

  describe('when the host receives another call', () => {
    test('the previous connection is closed and its late events do not reset the new one', () => {
      const { result, onRemoteStreamEnd } = renderMediaCall({ currentUsername: HOST });
      const peer = FakePeer.latest;
      openPeer(peer);

      const firstConnection = new FakeMediaConnection(GUEST_PEER_ID);
      emit(peer, 'call', firstConnection);
      emit(firstConnection, 'stream', new MediaStream());

      const secondConnection = new FakeMediaConnection(GUEST_PEER_ID);
      emit(peer, 'call', secondConnection);
      emit(secondConnection, 'stream', new MediaStream());

      expect(firstConnection.isClosed).toBe(true);
      expect(secondConnection.answer).toHaveBeenCalledTimes(1);

      emit(firstConnection, 'close');
      emit(firstConnection, 'stream', new MediaStream());
      emit(firstConnection, 'iceStateChanged', 'disconnected');
      advance(ICE_DISCONNECTED_TIMEOUT_MS);

      expect(secondConnection.isClosed).toBe(false);
      expect(result.current.remotePeerId).toBe(GUEST_PEER_ID);
      expect(result.current.activeConnectionRef.current).toBe(secondConnection);
      expect(onRemoteStreamEnd).not.toHaveBeenCalled();
    });
  });

  describe('when signaling drops during the call', () => {
    test('the peer reconnects with the same id and the call is kept', () => {
      const { result, peer, connection } = renderGuestInCall();

      act(() => {
        peer.simulateSocketLoss();
      });
      advance(RECONNECT_DELAY_MS - 1);
      expect(peer.reconnect).not.toHaveBeenCalled();

      advance(1);
      expect(peer.reconnect).toHaveBeenCalledTimes(1);
      expect(peer.destroyed).toBe(false);
      expect(connection.isClosed).toBe(false);
      expect(result.current.remotePeerId).toBe(HOST_PEER_ID);
      expect(FakePeer.instances).toHaveLength(1);
    });

    test('each failed attempt schedules the next one, without a limit', () => {
      const { peer } = renderGuestInCall();

      for (let attempt = 1; attempt <= 10; attempt += 1) {
        act(() => {
          peer.simulateSocketLoss();
        });
        advance(RECONNECT_DELAY_MS);
        expect(peer.reconnect).toHaveBeenCalledTimes(attempt);
      }

      expect(peer.destroyed).toBe(false);
      expect(FakePeer.instances).toHaveLength(1);
    });

    test('after reconnecting the guest calls again once the server returns the echo, even without open', () => {
      const { peer, connection } = renderGuestInCall();

      act(() => {
        peer.simulateSocketLoss();
      });
      emit(connection, 'close');
      advance(CALL_RETRY_INTERVAL_MS * 3);
      expect(peer.calls).toHaveLength(1);

      advance(RECONNECT_DELAY_MS);
      expect(peer.socket.send).toHaveBeenLastCalledWith({ type: 'LEAVE', dst: GUEST_PEER_ID });

      emit(peer.socket, 'message', { type: 'LEAVE', src: GUEST_PEER_ID, dst: GUEST_PEER_ID });
      expect(peer.calls).toHaveLength(2);
    });
  });

  describe('when the user comes back online', () => {
    test('a live socket answers with an echo and the peer does not reconnect', () => {
      const { peer } = renderGuestInCall();
      peer.socket.send.mockClear();

      act(() => {
        window.dispatchEvent(new Event('online'));
      });
      expect(peer.socket.send).toHaveBeenCalledWith({ type: 'LEAVE', dst: GUEST_PEER_ID });

      emit(peer.socket, 'message', { type: 'LEAVE', src: GUEST_PEER_ID, dst: GUEST_PEER_ID });
      advance(SIGNALING_CHECK_TIMEOUT_MS + RECONNECT_DELAY_MS);

      expect(peer.disconnected).toBe(false);
      expect(peer.reconnect).not.toHaveBeenCalled();
    });

    test('a socket without an echo is treated as stale: the peer disconnects and reconnects', () => {
      const { peer, connection } = renderGuestInCall();

      act(() => {
        window.dispatchEvent(new Event('online'));
      });
      advance(SIGNALING_CHECK_TIMEOUT_MS - 1);
      expect(peer.disconnected).toBe(false);

      advance(1);
      expect(peer.disconnected).toBe(true);

      advance(RECONNECT_DELAY_MS);
      expect(peer.reconnect).toHaveBeenCalledTimes(1);
      expect(connection.isClosed).toBe(false);
    });

    test('returning to the tab also makes the peer check the socket', () => {
      const { peer } = renderGuestInCall();
      peer.socket.send.mockClear();

      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });

      expect(peer.socket.send).toHaveBeenCalledWith({ type: 'LEAVE', dst: GUEST_PEER_ID });
    });
  });

  describe('when the first connection to the signaling server hangs', () => {
    test('the peer is recreated and events of the old peer are ignored', () => {
      renderMediaCall({ currentUsername: GUEST });
      const stalePeer = FakePeer.latest;

      advance(SIGNALING_READY_TIMEOUT_MS);
      expect(stalePeer.destroyed).toBe(true);

      advance(RECREATE_INTERVAL_MS);
      expect(FakePeer.instances).toHaveLength(2);
      const freshPeer = FakePeer.latest;

      act(() => {
        stalePeer.emit('open', stalePeer.id);
        stalePeer.emit('disconnected', stalePeer.id);
      });
      advance(RECONNECT_DELAY_MS);
      expect(stalePeer.calls).toHaveLength(0);
      expect(stalePeer.reconnect).not.toHaveBeenCalled();
      expect(freshPeer.calls).toHaveLength(0);

      openPeer(freshPeer);
      expect(freshPeer.calls).toHaveLength(1);
    });
  });

  describe('when the peer is destroyed while calling', () => {
    test('the pending call is dropped at once and the new peer calls without waiting for the timeout', () => {
      renderMediaCall({ currentUsername: GUEST });
      const peer = FakePeer.latest;
      openPeer(peer);
      const pendingCall = peer.lastCall;

      act(() => {
        peer.destroy();
      });
      expect(pendingCall.isClosed).toBe(true);

      advance(RECREATE_INTERVAL_MS);
      openPeer(FakePeer.latest);

      expect(FakePeer.instances).toHaveLength(2);
      expect(FakePeer.latest.calls).toHaveLength(1);
    });
  });

  describe('when the hook is unmounted', () => {
    test('the peer is destroyed and timers and listeners are removed', () => {
      const { unmount, peer, connection } = renderGuestInCall();

      unmount();

      expect(peer.destroyed).toBe(true);
      expect(connection.isClosed).toBe(true);

      peer.socket.send.mockClear();
      window.dispatchEvent(new Event('online'));
      document.dispatchEvent(new Event('visibilitychange'));
      vi.advanceTimersByTime(SIGNALING_READY_TIMEOUT_MS + CALL_TIMEOUT_MS + RECONNECT_DELAY_MS);

      expect(peer.socket.send).not.toHaveBeenCalled();
      expect(peer.reconnect).not.toHaveBeenCalled();
      expect(peer.calls).toHaveLength(1);
      expect(FakePeer.instances).toHaveLength(1);
    });
  });

  describe('when the page is open in two tabs', () => {
    beforeEach(() => {
      vi.useRealTimers();
    });

    test('a single tab does not treat its own message as foreign', async () => {
      const { result } = renderMediaCall({ currentUsername: GUEST });

      await act(async () => {
        await Promise.resolve();
      });

      expect(result.current.isActiveInAnotherTab).toBe(false);
    });

    test('the new tab takes the call and the old one destroys its peer', async () => {
      const firstTab = renderMediaCall({ currentUsername: GUEST });
      const firstPeer = FakePeer.latest;
      const secondTab = renderMediaCall({ currentUsername: GUEST });

      await vi.waitFor(() => expect(firstTab.result.current.isActiveInAnotherTab).toBe(true));

      expect(secondTab.result.current.isActiveInAnotherTab).toBe(false);
      expect(firstPeer.destroyed).toBe(true);
    });

    test('the continue-here button brings the call back to the old tab', async () => {
      const firstTab = renderMediaCall({ currentUsername: GUEST });
      const secondTab = renderMediaCall({ currentUsername: GUEST });
      await vi.waitFor(() => expect(firstTab.result.current.isActiveInAnotherTab).toBe(true));

      act(() => {
        firstTab.result.current.activateInThisTab();
      });

      await vi.waitFor(() => expect(secondTab.result.current.isActiveInAnotherTab).toBe(true));
      expect(firstTab.result.current.isActiveInAnotherTab).toBe(false);
      expect(FakePeer.latest.destroyed).toBe(false);
    });
  });
});
