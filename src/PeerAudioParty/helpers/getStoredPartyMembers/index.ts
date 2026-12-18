import { ELocalStorageKey } from '@app/core/localStorage/constants';

export const getStoredPartyMembers = (): string[] => {
  const storedValue = localStorage.getItem(ELocalStorageKey.AudioPartyMembers);
  if (!storedValue) return [];

  let parsedValue: unknown;
  try {
    parsedValue = JSON.parse(storedValue);
  } catch {
    return [];
  }

  if (!Array.isArray(parsedValue)) return [];
  return parsedValue.filter((member): member is string => typeof member === 'string' && member !== '');
};
