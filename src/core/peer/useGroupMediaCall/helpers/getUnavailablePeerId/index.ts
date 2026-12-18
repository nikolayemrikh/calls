const PEER_UNAVAILABLE_MESSAGE_PREFIX = 'Could not connect to peer ';

export const getUnavailablePeerId = (errorMessage: string): string | null => {
  if (!errorMessage.startsWith(PEER_UNAVAILABLE_MESSAGE_PREFIX)) return null;
  return errorMessage.slice(PEER_UNAVAILABLE_MESSAGE_PREFIX.length) || null;
};
