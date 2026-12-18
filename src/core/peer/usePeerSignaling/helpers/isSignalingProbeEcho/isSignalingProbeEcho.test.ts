import { describe, expect, test } from 'vitest';

import { isSignalingProbeEcho } from '.';

const PEER_ID = 'magic-towerspeer-audio-chat-alice';

describe('isSignalingProbeEcho', () => {
  describe("when the server returns this peer's probe message", () => {
    test('treats it as an echo', () => {
      expect(isSignalingProbeEcho({ type: 'LEAVE', src: PEER_ID, dst: PEER_ID }, PEER_ID)).toBe(true);
    });
  });

  describe('when the message comes from another peer', () => {
    test('does not treat it as an echo', () => {
      expect(isSignalingProbeEcho({ type: 'LEAVE', src: 'someone-else' }, PEER_ID)).toBe(false);
    });
  });

  describe('when the message has another type', () => {
    test.each(['OPEN', 'OFFER', 'CANDIDATE', 'EXPIRE'])('%s is not an echo', (type) => {
      expect(isSignalingProbeEcho({ type, src: PEER_ID }, PEER_ID)).toBe(false);
    });
  });

  describe('when it is not a server message', () => {
    test.each([null, undefined, 'LEAVE', 42, {}])('%s is not an echo', (message) => {
      expect(isSignalingProbeEcho(message, PEER_ID)).toBe(false);
    });
  });
});
