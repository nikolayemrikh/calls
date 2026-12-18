import { ELocalStorageKey } from '@app/core/localStorage/constants';
import { v4 as uuid } from 'uuid';

export const getPeerToken = (): string => {
  const storedToken = localStorage.getItem(ELocalStorageKey.PeerToken);
  if (storedToken) return storedToken;
  const token = uuid();
  localStorage.setItem(ELocalStorageKey.PeerToken, token);
  return token;
};
