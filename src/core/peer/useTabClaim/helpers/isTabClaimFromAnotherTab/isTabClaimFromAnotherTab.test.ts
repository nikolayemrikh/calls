import { describe, expect, test } from 'vitest';

import { TAB_CLAIM_MESSAGE_TYPE } from '@app/core/peer/constants';
import { isTabClaimFromAnotherTab } from '.';

describe('isTabClaimFromAnotherTab', () => {
  describe('when another tab takes the call', () => {
    test('recognizes the message', () => {
      expect(isTabClaimFromAnotherTab({ type: TAB_CLAIM_MESSAGE_TYPE, tabId: 'other' }, 'this')).toBe(true);
    });
  });

  describe('when the message was sent by the same tab', () => {
    test('ignores it', () => {
      expect(isTabClaimFromAnotherTab({ type: TAB_CLAIM_MESSAGE_TYPE, tabId: 'this' }, 'this')).toBe(false);
    });
  });

  describe('when an unrelated message arrives', () => {
    test.each([{ type: 'other', tabId: 'other' }, { type: TAB_CLAIM_MESSAGE_TYPE }, null, 'claim'])(
      '%s is ignored',
      (message) => {
        expect(isTabClaimFromAnotherTab(message, 'this')).toBe(false);
      }
    );
  });
});
