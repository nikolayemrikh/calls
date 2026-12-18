import { describe, expect, test } from 'vitest';

import { PARTY_MEMBER_SEARCH_PARAM, getPartyInviteUrl } from '.';

describe('getPartyInviteUrl', () => {
  describe('when the current user shares the party', () => {
    test('puts the current user and all members into the link', () => {
      const url = new URL(getPartyInviteUrl('https://calls.example', 'bob', ['alice', 'carol']));

      expect(url.pathname).toBe('/audio_party');
      expect(url.searchParams.getAll(PARTY_MEMBER_SEARCH_PARAM)).toEqual(['bob', 'alice', 'carol']);
    });
  });

  describe('when a username has special characters', () => {
    test('the name survives the round trip', () => {
      const url = new URL(getPartyInviteUrl('https://calls.example', 'bob', ['a&b=c д']));

      expect(url.searchParams.getAll(PARTY_MEMBER_SEARCH_PARAM)).toEqual(['bob', 'a&b=c д']);
    });
  });
});
