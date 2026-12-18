import { FC } from 'react';

import { Route, Routes as RouterRoutes } from 'react-router-dom';

import { PeerAudio } from '@app/PeerAudio';
import { PeerAudioParty } from '@app/PeerAudioParty';
import { PeerBotVideo } from '@app/PeerBotVideo';
import { PeerChat } from '@app/PeerChat';
import { PeerLobby } from '@app/PeerLobby';
import { PeerVideo } from '@app/PeerVideo';
import { routes } from './routes';

export const Routes: FC = () => {
  return (
    <RouterRoutes>
      <Route path={routes.lobby} element={<PeerLobby />} />
      <Route path={`${routes.chat}/:id`} element={<PeerChat />} />
      <Route path={`${routes.call}/:username`} element={<PeerVideo />} />
      <Route path={`${routes.audio_call}/:username`} element={<PeerAudio />} />
      <Route path={routes.audio_party} element={<PeerAudioParty />} />
      <Route path={`${routes.bot_call}/:host_user_id`} element={<PeerBotVideo />} />
    </RouterRoutes>
  );
};
