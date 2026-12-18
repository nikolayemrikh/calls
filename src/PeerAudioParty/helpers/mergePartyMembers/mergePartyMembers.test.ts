import { describe, expect, test } from 'vitest';

import { mergePartyMembers } from '.';

describe('mergePartyMembers', () => {
  describe('when new members are added', () => {
    test('appends them after the existing ones', () => {
      expect(mergePartyMembers(['alice'], ['carol', 'dave'], 'bob')).toEqual(['alice', 'carol', 'dave']);
    });

    test('normalizes the names like the username form does', () => {
      expect(mergePartyMembers([], ['  Carol '], 'bob')).toEqual(['carol']);
    });
  });

  describe('when the added names are already known', () => {
    test('skips duplicates, the current user and empty names', () => {
      expect(mergePartyMembers(['alice'], ['alice', 'bob', '', 'carol', 'carol'], 'bob')).toEqual(['alice', 'carol']);
    });
  });
});
