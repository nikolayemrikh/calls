export const isCallInitiator = (currentUsername: string, otherUsername: string): boolean =>
  currentUsername < otherUsername;
