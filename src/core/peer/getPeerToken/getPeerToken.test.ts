import { beforeEach, describe, expect, test } from 'vitest';

import { getPeerToken } from '.';
import { ELocalStorageKey } from '../../localStorage/constants';

describe('getPeerToken', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  describe('when no token is stored yet', () => {
    test('creates a token and stores it', () => {
      const token = getPeerToken();

      expect(token).not.toBe('');
      expect(localStorage.getItem(ELocalStorageKey.PeerToken)).toBe(token);
    });
  });

  describe('when a token is already stored', () => {
    test('returns the stored token', () => {
      localStorage.setItem(ELocalStorageKey.PeerToken, 'stored-token');

      expect(getPeerToken()).toBe('stored-token');
    });

    test('returns the same token on every call', () => {
      expect(getPeerToken()).toBe(getPeerToken());
    });
  });
});
