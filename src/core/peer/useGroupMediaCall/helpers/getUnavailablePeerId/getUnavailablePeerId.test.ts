import { describe, expect, test } from 'vitest';

import { getUnavailablePeerId } from '.';

describe('getUnavailablePeerId', () => {
  describe('when peerjs reports an unavailable peer', () => {
    test('returns the peer id from the message', () => {
      expect(getUnavailablePeerId('Could not connect to peer magic-towerspeer-audio-party-carol')).toBe(
        'magic-towerspeer-audio-party-carol'
      );
    });
  });

  describe('when the message has another format', () => {
    test.each(['Something went wrong', 'Could not connect to peer ', ''])('returns null for "%s"', (message) => {
      expect(getUnavailablePeerId(message)).toBeNull();
    });
  });
});
