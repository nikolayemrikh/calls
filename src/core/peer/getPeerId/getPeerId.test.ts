import { describe, expect, test } from 'vitest';

import { getPeerId } from '.';
import { getUsernameFromPeerId } from '../getUsernameFromPeerId';

describe('getPeerId', () => {
  describe('when building a peer id for a page', () => {
    test('prefixes the username with the app and page prefixes', () => {
      expect(getPeerId('peer-audio-chat', 'alice')).toBe('magic-towerspeer-audio-chat-alice');
    });
  });

  describe('when the username contains the separator', () => {
    test('getUsernameFromPeerId restores the original username', () => {
      const username = 'host-0f8fad5b-d9cb-469f-a165-70867728950e';

      expect(getUsernameFromPeerId('peer-audio-chat', getPeerId('peer-audio-chat', username))).toBe(username);
    });
  });
});
