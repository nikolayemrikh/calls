import { routes } from '@app/Routes/routes';

export const PARTY_MEMBER_SEARCH_PARAM = 'member';

export const getPartyInviteUrl = (origin: string, currentUsername: string, members: string[]): string => {
  const url = new URL(routes.audio_party, origin);
  for (const member of [currentUsername, ...members]) url.searchParams.append(PARTY_MEMBER_SEARCH_PARAM, member);
  return url.toString();
};
