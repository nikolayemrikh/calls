import { PageMain } from '@app/components/PageMain';
import { RemoteAudio } from '@app/components/RemoteAudio';
import { SettingsDialog } from '@app/components/SettingsDialog';
import { ETestId } from '@app/constant/testIds';
import { ELocalStorageKey } from '@app/core/localStorage/constants';
import { useLocalAudio } from '@app/core/media/useLocalAudio';
import { getPeerId } from '@app/core/peer/getPeerId';
import { useGroupMediaCall } from '@app/core/peer/useGroupMediaCall';
import { useSentAudioTrack } from '@app/core/peer/useSentAudioTrack';
import { useTabClaim } from '@app/core/peer/useTabClaim';
import { Delete, Mic, MicOff, Settings } from '@mui/icons-material';
import { Button, Card, IconButton, Stack, TextField, Typography } from '@mui/material';
import { captureException } from '@sentry/react';
import copy from 'copy-to-clipboard';
import { FC, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { P, match } from 'ts-pattern';
import { v7 as uuid } from 'uuid';
import { PARTY_MEMBER_SEARCH_PARAM, getPartyInviteUrl } from './helpers/getPartyInviteUrl';
import { getStoredPartyMembers } from './helpers/getStoredPartyMembers';
import { mergePartyMembers } from './helpers/mergePartyMembers';

const PAGE_PREFIX = 'peer-audio-party';

export const PeerAudioParty: FC = () => {
  const currentUsername = useMemo(() => {
    const storedUsername = localStorage.getItem(ELocalStorageKey.Username);
    if (storedUsername) return storedUsername;
    const randomUsername = uuid();
    localStorage.setItem(ELocalStorageKey.Username, randomUsername);
    return randomUsername;
  }, []);

  const [searchParams, setSearchParams] = useSearchParams();
  const [members, setMembers] = useState(() =>
    mergePartyMembers(getStoredPartyMembers(), searchParams.getAll(PARTY_MEMBER_SEARCH_PARAM), currentUsername)
  );
  const [newMember, setNewMember] = useState('');

  useEffect(() => {
    localStorage.setItem(ELocalStorageKey.AudioPartyMembers, JSON.stringify(members));
  }, [members]);

  useEffect(() => {
    if (!searchParams.has(PARTY_MEMBER_SEARCH_PARAM)) return;
    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams]);

  const { isActiveInAnotherTab, activateInThisTab } = useTabClaim(getPeerId(PAGE_PREFIX, currentUsername));

  const localAudio = useLocalAudio(!isActiveInAnotherTab);
  const { mediaStream, mediaErrorMessage, forgetAudioOutputDevice } = localAudio;

  const { remoteStreams, getConnections } = useGroupMediaCall({
    pagePrefix: PAGE_PREFIX,
    currentUsername,
    memberUsernames: members,
    mediaStream,
    isEnabled: !isActiveInAnotherTab,
  });

  useSentAudioTrack(localAudio.audioTrack, getConnections);

  const [playAttempt, setPlayAttempt] = useState(0);
  const [blockedPlaybackUsernames, setBlockedPlaybackUsernames] = useState<string[]>([]);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  const handlePlaybackBlockedChange = useCallback((username: string, isBlocked: boolean) => {
    setBlockedPlaybackUsernames((current) => {
      const others = current.filter((blockedUsername) => blockedUsername !== username);
      return isBlocked ? [...others, username] : others;
    });
  }, []);

  const handleSinkError = useCallback(
    (error: unknown) => {
      captureException(new Error(`Failed to set audio output device: ${String(error)}`));
      forgetAudioOutputDevice();
    },
    [forgetAudioOutputDevice]
  );

  const handleAddMember = () => {
    setMembers((current) => mergePartyMembers(current, [newMember], currentUsername));
    setNewMember('');
  };

  const handleRemoveMember = (member: string) => {
    setMembers((current) => current.filter((currentMember) => currentMember !== member));
  };

  return (
    <PageMain>
      <Stack direction="column" flexGrow={1} gap={2} alignItems="center" justifyContent="space-between">
        {Object.entries(remoteStreams).map(([username, stream]) => (
          <RemoteAudio
            key={`${username}-${playAttempt}`}
            stream={stream}
            sinkId={localAudio.audioSinkId}
            onPlaybackBlockedChange={(isBlocked) => handlePlaybackBlockedChange(username, isBlocked)}
            onSinkError={handleSinkError}
          />
        ))}

        {match({ isActiveInAnotherTab, mediaErrorMessage })
          .with({ isActiveInAnotherTab: true }, () => (
            <Card data-testid={ETestId.ACTIVE_IN_ANOTHER_TAB} sx={{ padding: 4, width: '100%', maxWidth: 500 }}>
              <Stack direction="column" gap={2}>
                <Typography variant="h6" textAlign="center">
                  Туса открыта в другой вкладке
                </Typography>
                <Button variant="contained" size="large" onClick={activateInThisTab}>
                  Продолжить здесь
                </Button>
              </Stack>
            </Card>
          ))
          .with({ mediaErrorMessage: P.nonNullable }, ({ mediaErrorMessage }) => (
            <Card data-testid={ETestId.MEDIA_ERROR} sx={{ padding: 4, width: '100%', maxWidth: 500 }}>
              <Stack direction="column" gap={2}>
                <Typography variant="h6" textAlign="center">
                  {mediaErrorMessage.title}
                </Typography>
                <Typography variant="body2" textAlign="center">
                  {mediaErrorMessage.description}
                </Typography>
                {mediaErrorMessage.isRetriable && (
                  <Button variant="contained" size="large" onClick={localAudio.retryMediaRequest}>
                    Повторить
                  </Button>
                )}
              </Stack>
            </Card>
          ))
          .with({ isActiveInAnotherTab: false, mediaErrorMessage: null }, () => null)
          .exhaustive()}

        <Card sx={{ padding: 4, width: '100%', maxWidth: 500 }}>
          <Stack direction="column" gap={2}>
            <Typography variant="h5">Туса</Typography>
            <Typography variant="body2">Вы: {currentUsername}</Typography>

            <Stack direction="column" gap={1}>
              {members.map((member) => (
                <Stack
                  key={member}
                  data-testid={ETestId.PARTY_MEMBER}
                  direction="row"
                  alignItems="center"
                  justifyContent="space-between"
                  gap={2}
                >
                  <Stack direction="column">
                    <Typography variant="body1">{member}</Typography>
                    {remoteStreams[member] ? (
                      <Typography data-testid={ETestId.PARTY_MEMBER_STATUS} variant="caption" color="success.main">
                        подключён
                      </Typography>
                    ) : (
                      <Typography data-testid={ETestId.PARTY_MEMBER_STATUS} variant="caption" color="text.secondary">
                        не подключён
                      </Typography>
                    )}
                  </Stack>
                  <IconButton aria-label={`Удалить ${member}`} onClick={() => handleRemoveMember(member)}>
                    <Delete />
                  </IconButton>
                </Stack>
              ))}
              {members.length === 0 && (
                <Typography variant="body2" color="text.secondary">
                  Добавьте участников по юзернейму
                </Typography>
              )}
            </Stack>

            <Stack
              direction="row"
              gap={1}
              component="form"
              onSubmit={(event) => {
                event.preventDefault();
                handleAddMember();
              }}
            >
              <TextField
                label="Юзернейм участника"
                size="small"
                fullWidth
                autoCapitalize="none"
                autoCorrect="off"
                autoComplete="off"
                value={newMember}
                onChange={(event) => setNewMember(event.target.value.toLowerCase())}
              />
              <Button type="submit" variant="outlined" disabled={!newMember.trim()}>
                Добавить
              </Button>
            </Stack>

            <Button
              variant="contained"
              onClick={() => {
                copy(getPartyInviteUrl(window.location.origin, currentUsername, members));
              }}
            >
              Скопировать ссылку
            </Button>
          </Stack>
        </Card>

        {blockedPlaybackUsernames.length > 0 && (
          <Button variant="contained" size="large" onClick={() => setPlayAttempt((current) => current + 1)}>
            Нажмите, чтобы слышать собеседников
          </Button>
        )}

        <Stack direction="column" alignItems="center" gap={1} paddingBottom={4}>
          {localAudio.isMicrophoneEnabled ? (
            <Button
              disabled={!mediaStream}
              variant="contained"
              onClick={localAudio.disableMicrophone}
              startIcon={<Mic />}
            >
              Микрофон включён
            </Button>
          ) : (
            <Button
              disabled={!mediaStream}
              variant="outlined"
              onClick={localAudio.enableMicrophone}
              startIcon={<MicOff />}
            >
              Микрофон выключен
            </Button>
          )}
          <Button startIcon={<Settings />} onClick={() => setIsSettingsOpen(true)}>
            Настройки
          </Button>
        </Stack>

        <SettingsDialog
          isOpen={isSettingsOpen}
          onClose={() => setIsSettingsOpen(false)}
          audioInputDevices={localAudio.audioInputDevices}
          audioOutputDevices={localAudio.audioOutputDevices}
          audioInputDeviceId={localAudio.currentAudioInputDeviceId}
          onAudioInputDeviceIdChange={localAudio.changeAudioInputDeviceId}
          audioOutputDeviceId={localAudio.currentAudioOutputDeviceId}
          onAudioOutputDeviceIdChange={localAudio.changeAudioOutputDeviceId}
        />
      </Stack>
    </PageMain>
  );
};
