import { TAB_CLAIM_MESSAGE_TYPE } from '@app/core/peer/constants';

export const isTabClaimFromAnotherTab = (message: unknown, tabId: string): boolean =>
  typeof message === 'object' &&
  message !== null &&
  'type' in message &&
  message.type === TAB_CLAIM_MESSAGE_TYPE &&
  'tabId' in message &&
  message.tabId !== tabId;
