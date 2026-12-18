import { ELocalStorageKey } from '@app/core/localStorage/constants';
import { beforeEach, describe, expect, test } from 'vitest';

import { getStoredPartyMembers } from '.';

describe('getStoredPartyMembers', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  describe('when nothing is stored', () => {
    test('returns an empty list', () => {
      expect(getStoredPartyMembers()).toEqual([]);
    });
  });

  describe('when a list of usernames is stored', () => {
    test('returns it', () => {
      localStorage.setItem(ELocalStorageKey.AudioPartyMembers, JSON.stringify(['alice', 'carol']));

      expect(getStoredPartyMembers()).toEqual(['alice', 'carol']);
    });

    test('skips values that are not usernames', () => {
      localStorage.setItem(ELocalStorageKey.AudioPartyMembers, JSON.stringify(['alice', 42, '', null]));

      expect(getStoredPartyMembers()).toEqual(['alice']);
    });
  });

  describe('when the stored value is broken', () => {
    test.each(['not json', '{"alice":true}', '"alice"'])('returns an empty list for %s', (storedValue) => {
      localStorage.setItem(ELocalStorageKey.AudioPartyMembers, storedValue);

      expect(getStoredPartyMembers()).toEqual([]);
    });
  });
});
