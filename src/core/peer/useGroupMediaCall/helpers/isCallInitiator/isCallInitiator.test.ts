import { describe, expect, test } from 'vitest';

import { isCallInitiator } from '.';

describe('isCallInitiator', () => {
  describe('when comparing two members', () => {
    test('the member with the smaller name calls', () => {
      expect(isCallInitiator('alice', 'bob')).toBe(true);
    });

    test('the member with the greater name waits for the call', () => {
      expect(isCallInitiator('bob', 'alice')).toBe(false);
    });

    test('exactly one member of every pair calls', () => {
      const pairs: [string, string][] = [
        ['alice', 'bob'],
        ['host-1', 'host-10'],
        ['Zed', 'amy'],
      ];
      for (const [first, second] of pairs) {
        expect(isCallInitiator(first, second)).not.toBe(isCallInitiator(second, first));
      }
    });
  });

  describe('when the names are the same', () => {
    test('nobody calls', () => {
      expect(isCallInitiator('alice', 'alice')).toBe(false);
    });
  });
});
