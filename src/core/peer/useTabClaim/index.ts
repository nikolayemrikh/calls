import { TAB_CLAIM_MESSAGE_TYPE } from '@app/core/peer/constants';
import { isTabClaimFromAnotherTab } from '@app/core/peer/useTabClaim/helpers/isTabClaimFromAnotherTab';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { v4 as uuid } from 'uuid';

type TUseTabClaim = {
  isActiveInAnotherTab: boolean;
  activateInThisTab: () => void;
};

export const useTabClaim = (channelName: string): TUseTabClaim => {
  const [isActiveInAnotherTab, setIsActiveInAnotherTab] = useState(false);
  const tabId = useMemo(() => uuid(), []);

  useEffect(() => {
    if (isActiveInAnotherTab) return;

    const channel = new BroadcastChannel(channelName);
    channel.onmessage = (event: MessageEvent<unknown>) => {
      if (isTabClaimFromAnotherTab(event.data, tabId)) setIsActiveInAnotherTab(true);
    };
    channel.postMessage({ type: TAB_CLAIM_MESSAGE_TYPE, tabId });

    return () => {
      channel.close();
    };
  }, [channelName, tabId, isActiveInAnotherTab]);

  const activateInThisTab = useCallback(() => {
    setIsActiveInAnotherTab(false);
  }, []);

  return { isActiveInAnotherTab, activateInThisTab };
};
