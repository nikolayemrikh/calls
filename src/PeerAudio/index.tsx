import { SettingsDialog } from '@app/components/SettingsDialog';
import { ETestId } from '@app/constant/testIds';
import { ELocalStorageKey } from '@app/core/localStorage/constants';
import { playMediaElement } from '@app/core/media/playMediaElement';
import { useLocalAudio } from '@app/core/media/useLocalAudio';
import { getPeerId } from '@app/core/peer/getPeerId';
import { getUsernameFromPeerId } from '@app/core/peer/getUsernameFromPeerId';
import { useMediaCall } from '@app/core/peer/useMediaCall';
import { useSentAudioTrack } from '@app/core/peer/useSentAudioTrack';
import { useTabClaim } from '@app/core/peer/useTabClaim';
import { Mic, MicOff, Settings } from '@mui/icons-material';
import { Button, Card, Stack, Typography } from '@mui/material';
import { captureException } from '@sentry/react';
import copy from 'copy-to-clipboard';
import { FC, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { P, match } from 'ts-pattern';
import { v7 as uuid } from 'uuid';

const PAGE_PREFIX = 'peer-audio-chat';

export const PeerAudio: FC = () => {
  const { username: hostUsername } = useParams();
  if (!hostUsername) throw new Error('hostUsername is required');

  const currentUsername = useMemo(() => {
    const storedUsername = localStorage.getItem(ELocalStorageKey.Username);
    if (storedUsername) return storedUsername;
    const randomUsername = uuid();
    localStorage.setItem(ELocalStorageKey.Username, randomUsername);
    return randomUsername;
  }, []);

  const audioRef = useRef<HTMLAudioElement>(null);
  const [isPlaybackBlocked, setIsPlaybackBlocked] = useState(false);

  const handleRemoteStream = useCallback(async (stream: MediaStream) => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.srcObject = stream;
    const isPlaying = await playMediaElement(audio);
    if (audio.srcObject !== stream) return;
    setIsPlaybackBlocked(!isPlaying);
  }, []);

  const handleRemoteStreamEnd = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.srcObject = null;
    }
  }, []);

  const { isActiveInAnotherTab, activateInThisTab } = useTabClaim(getPeerId(PAGE_PREFIX, currentUsername));

  const localAudio = useLocalAudio(!isActiveInAnotherTab);
  const { mediaStream, mediaErrorMessage, audioSinkId, forgetAudioOutputDevice } = localAudio;

  const { activeConnectionRef, remotePeerId: otherUserName } = useMediaCall({
    pagePrefix: PAGE_PREFIX,
    currentUsername,
    hostUsername,
    mediaStream,
    isEnabled: !isActiveInAnotherTab,
    onRemoteStream: handleRemoteStream,
    onRemoteStreamEnd: handleRemoteStreamEnd,
  });

  const getConnections = useCallback(
    () => (activeConnectionRef.current ? [activeConnectionRef.current] : []),
    [activeConnectionRef]
  );

  useSentAudioTrack(localAudio.audioTrack, getConnections);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio?.setSinkId || !audioSinkId) return;

    const setId = async () => {
      try {
        await audio.setSinkId(audioSinkId);
      } catch (error) {
        captureException(new Error(`Failed to set audio output device: ${String(error)}`), {
          extra: { deviceId: audioSinkId },
        });
        forgetAudioOutputDevice();
      }
    };

    setId();
  }, [audioSinkId, forgetAudioOutputDevice]);

  return (
    <Stack direction="column" flexGrow={1} gap={2} height="100%" position="relative">
      <audio data-testid={ETestId.REMOTE_MEDIA} ref={audioRef} autoPlay playsInline />

      {match({ isActiveInAnotherTab, mediaErrorMessage, otherUserName })
        .with({ isActiveInAnotherTab: true }, () => (
          <Stack direction="column" flexGrow={1} gap={4} alignItems="center" justifyContent="center" padding={2}>
            <Stack direction="row" justifyContent="center" width="100%">
              <Card data-testid={ETestId.ACTIVE_IN_ANOTHER_TAB} sx={{ padding: 4, flexBasis: 500 }}>
                <Stack direction="column" gap={2}>
                  <Typography variant="h6" textAlign="center">
                    Звонок открыт в другой вкладке
                  </Typography>
                  <Button variant="contained" size="large" onClick={activateInThisTab}>
                    Продолжить здесь
                  </Button>
                </Stack>
              </Card>
            </Stack>
          </Stack>
        ))
        .with({ mediaErrorMessage: P.nonNullable }, ({ mediaErrorMessage }) => (
          <Stack direction="column" flexGrow={1} gap={4} alignItems="center" justifyContent="center" padding={2}>
            <Stack direction="row" justifyContent="center" width="100%">
              <Card data-testid={ETestId.MEDIA_ERROR} sx={{ padding: 4, flexBasis: 500 }}>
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
            </Stack>
          </Stack>
        ))
        .with({ otherUserName: P.string }, ({ otherUserName }) => (
          <Stack
            data-testid={ETestId.CALL_IN_PROGRESS}
            direction="column"
            flexGrow={1}
            gap={4}
            alignItems="center"
            justifyContent="center"
            padding={2}
          >
            <Typography variant="h5" textAlign="center">
              Аудиозвонок идёт
            </Typography>
            <Typography data-testid={ETestId.REMOTE_USERNAME} variant="body1">
              Собеседник: {getUsernameFromPeerId(PAGE_PREFIX, otherUserName)}
            </Typography>
            {isPlaybackBlocked && (
              <Button
                variant="contained"
                size="large"
                onClick={async () => {
                  const audio = audioRef.current;
                  if (!audio) return;
                  setIsPlaybackBlocked(!(await playMediaElement(audio)));
                }}
              >
                Нажмите, чтобы слышать собеседника
              </Button>
            )}
          </Stack>
        ))
        .with({ otherUserName: null }, () => (
          <Stack direction="column" flexGrow={1} gap={4} alignItems="center" justifyContent="center" padding={2}>
            {currentUsername === hostUsername ? (
              <Stack direction="row" justifyContent="center" width="100%">
                <Card data-testid={ETestId.HOST_INVITE} sx={{ padding: 4, flexBasis: 500 }}>
                  <Stack direction="column" gap={2}>
                    <Typography variant="body2" textAlign="center" textOverflow="ellipsis">
                      {window.location.href}
                    </Typography>
                    <Button
                      variant="contained"
                      size="large"
                      onClick={() => {
                        copy(window.location.href);
                      }}
                    >
                      Скопировать ссылку
                    </Button>
                    <Typography variant="body2" textAlign="center">
                      Нажмите скопировать ссылку и поделитесь ею с собеседником
                    </Typography>
                    <Typography variant="body2" textAlign="center">
                      Затем дождитесь его подключения здесь
                    </Typography>
                  </Stack>
                </Card>
              </Stack>
            ) : (
              <Typography data-testid={ETestId.WAITING_FOR_HOST} variant="body1" textAlign="center">
                Ждём пока кто-нибудь подключится...
              </Typography>
            )}
          </Stack>
        ))
        .exhaustive()}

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
        <Button
          startIcon={<Settings />}
          onClick={() => {
            setIsSettingsOpen(true);
          }}
        >
          Настройки
        </Button>
      </Stack>

      <SettingsDialog
        isOpen={isSettingsOpen}
        onClose={() => {
          setIsSettingsOpen(false);
        }}
        audioInputDevices={localAudio.audioInputDevices}
        audioOutputDevices={localAudio.audioOutputDevices}
        audioInputDeviceId={localAudio.currentAudioInputDeviceId}
        onAudioInputDeviceIdChange={localAudio.changeAudioInputDeviceId}
        audioOutputDeviceId={localAudio.currentAudioOutputDeviceId}
        onAudioOutputDeviceIdChange={localAudio.changeAudioOutputDeviceId}
      />
    </Stack>
  );
};
