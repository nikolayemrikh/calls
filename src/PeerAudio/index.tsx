import { SettingsDialog } from '@app/components/SettingsDialog';
import { ETestId } from '@app/constant/testIds';
import { ELocalStorageKey } from '@app/core/localStorage/constants';
import { EMediaErrorKind, EMediaKind } from '@app/core/media/enums';
import { getDefaultAudioOutputDeviceId } from '@app/core/media/getDefaultAudioOutputDeviceId';
import { getMediaErrorKind, isMediaErrorFatal } from '@app/core/media/getMediaErrorKind';
import { getMediaErrorMessage } from '@app/core/media/getMediaErrorMessage';
import { getUserMedia } from '@app/core/media/getUserMedia';
import { playMediaElement } from '@app/core/media/playMediaElement';
import { useAudioDevices } from '@app/core/media/useAudioDevices';
import { getUsernameFromPeerId } from '@app/core/peer/getUsernameFromPeerId';
import { useMediaCall } from '@app/core/peer/useMediaCall';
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

  const [mediaStream, setMediaStream] = useState<MediaStream | null>(null);
  const [isPlaybackBlocked, setIsPlaybackBlocked] = useState(false);
  const [mediaErrorKind, setMediaErrorKind] = useState<EMediaErrorKind | null>(null);
  const [isMediaRequestPaused, setIsMediaRequestPaused] = useState(false);
  const [hasLiveAudioTrack, setHasLiveAudioTrack] = useState(false);

  const {
    activeConnectionRef,
    remotePeerId: otherUserName,
    isActiveInAnotherTab,
    activateInThisTab,
  } = useMediaCall({
    pagePrefix: PAGE_PREFIX,
    currentUsername,
    hostUsername,
    mediaStream,
    onRemoteStream: handleRemoteStream,
    onRemoteStreamEnd: handleRemoteStreamEnd,
  });

  const [isMicrophoneEnabled, setIsMicrophoneEnabled] = useState(
    () => localStorage.getItem(ELocalStorageKey.MicrophoneEnabled) !== 'false'
  );
  const isMicrophoneEnabledRef = useRef(isMicrophoneEnabled);

  useEffect(() => {
    isMicrophoneEnabledRef.current = isMicrophoneEnabled;
  }, [isMicrophoneEnabled]);

  const localStream = useMemo(() => new MediaStream(), []);

  const applyTrack = useCallback(
    async (track: MediaStreamTrack) => {
      const { kind } = track;

      // Свежий трек всегда приходит с enabled === true, так что смена микрофона
      // включила бы звук в обход кнопки мьюта.
      if (kind === 'audio') track.enabled = isMicrophoneEnabledRef.current;

      if (kind === 'audio') {
        track.addEventListener('ended', () => {
          if (localStream.getTracks().includes(track)) setHasLiveAudioTrack(false);
        });
      }

      const connection = activeConnectionRef.current;
      if (connection) {
        const sender = connection.peerConnection.getSenders()?.find((s: RTCRtpSender) => s.track?.kind === kind);
        if (sender) {
          console.debug(`Replacing ${kind} track...`);
          await sender.replaceTrack(track);
        }
      }

      for (const previousTrack of localStream.getTracks()) {
        if (previousTrack.kind !== kind || previousTrack === track) continue;
        localStream.removeTrack(previousTrack);
        previousTrack.stop();
      }
      localStream.addTrack(track);
    },
    [localStream, activeConnectionRef]
  );

  useEffect(
    () => () => {
      localStream.getTracks().forEach((track) => track.stop());
    },
    [localStream]
  );

  useEffect(() => {
    if (!isActiveInAnotherTab) return;

    for (const track of localStream.getTracks()) {
      localStream.removeTrack(track);
      track.stop();
    }
    setMediaStream(null);
    setHasLiveAudioTrack(false);
  }, [isActiveInAnotherTab, localStream]);

  useEffect(() => {
    if (isMediaRequestPaused || hasLiveAudioTrack || isActiveInAnotherTab) return;

    let isCleaned = false;
    let isRunning = false;
    let isDone = false;

    const requestMedia = async () => {
      if (isCleaned || isRunning || isDone) return;
      try {
        isRunning = true;

        let ms: MediaStream;
        try {
          ms = await getUserMedia({
            video: false,
            audio: true,
          });
        } catch (error) {
          const kind = getMediaErrorKind(error);
          setMediaErrorKind(kind);

          if (!isMediaErrorFatal(kind)) return;

          isDone = true;
          setIsMediaRequestPaused(true);
          captureException(new Error(`getUserMedia failed: ${kind}`), {
            extra: { kind, userAgent: navigator.userAgent },
          });
          return;
        }

        const audioTrack = ms.getAudioTracks()[0];
        if (isCleaned || !audioTrack) {
          ms.getTracks().forEach((track) => track.stop());
          return;
        }

        isDone = true;
        window.clearInterval(interval);
        setMediaErrorKind(null);

        await applyTrack(audioTrack);

        setMediaStream(localStream);
        setHasLiveAudioTrack(true);
      } finally {
        isRunning = false;
      }
    };

    requestMedia();

    const interval = window.setInterval(requestMedia, 1000);

    return () => {
      isCleaned = true;
      window.clearInterval(interval);
    };
  }, [applyTrack, localStream, isMediaRequestPaused, hasLiveAudioTrack, isActiveInAnotherTab]);

  useEffect(() => {
    if (!mediaStream) return;

    for (const track of mediaStream.getAudioTracks()) {
      track.enabled = isMicrophoneEnabled;
    }
  }, [mediaStream, isMicrophoneEnabled]);

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [audioInputDeviceId, setAudioInputDeviceId] = useState<string | null>(() =>
    localStorage.getItem(ELocalStorageKey.AudioInputDeviceId)
  );
  const [audioOutputDeviceId, setAudioOutputDeviceId] = useState<string | null>(() =>
    localStorage.getItem(ELocalStorageKey.AudioOutputDeviceId)
  );

  const handleAudioInputDeviceIdChange = useCallback((deviceId: string) => {
    localStorage.setItem(ELocalStorageKey.AudioInputDeviceId, deviceId);
    setAudioInputDeviceId(deviceId);
  }, []);

  const handleAudioOutputDeviceIdChange = useCallback((deviceId: string) => {
    localStorage.setItem(ELocalStorageKey.AudioOutputDeviceId, deviceId);
    setAudioOutputDeviceId(deviceId);
  }, []);

  const { inputs: audioInputDevices, outputs: audioOutputDevices } = useAudioDevices(mediaStream !== null);
  const isAudioOutputDeviceAvailable = audioOutputDevices.some((device) => device.deviceId === audioOutputDeviceId);

  useEffect(() => {
    if (!audioInputDeviceId || !mediaStream) return;

    const currentTrack = mediaStream.getAudioTracks()[0];
    if (currentTrack?.getSettings().deviceId === audioInputDeviceId) return;

    let isCleaned = false;

    const applyDevice = async () => {
      let ms: MediaStream;
      try {
        ms = await getUserMedia({ video: false, audio: { deviceId: { exact: audioInputDeviceId } } });
      } catch (error) {
        captureException(new Error(`Failed to switch microphone: ${getMediaErrorKind(error)}`), {
          extra: { deviceId: audioInputDeviceId },
        });
        // Сохранённого микрофона может уже не быть — забываем его, чтобы остаться на устройстве по умолчанию.
        localStorage.removeItem(ELocalStorageKey.AudioInputDeviceId);
        if (!isCleaned) setAudioInputDeviceId(null);
        return;
      }

      const track = ms.getAudioTracks()[0];
      if (isCleaned || !track) {
        for (const acquiredTrack of ms.getTracks()) acquiredTrack.stop();
        return;
      }

      await applyTrack(track);
    };

    applyDevice();

    return () => {
      isCleaned = true;
    };
  }, [audioInputDeviceId, mediaStream, applyTrack]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio?.setSinkId) return;
    if (!audioOutputDeviceId || !isAudioOutputDeviceAvailable) return;

    const setId = async () => {
      try {
        await audio.setSinkId(audioOutputDeviceId);
      } catch (error) {
        captureException(new Error(`Failed to set audio output device: ${String(error)}`), {
          extra: { deviceId: audioOutputDeviceId },
        });
        // Сохранённый динамик мог исчезнуть — откатываемся на устройство по умолчанию.
        localStorage.removeItem(ELocalStorageKey.AudioOutputDeviceId);
        setAudioOutputDeviceId(null);
      }
    };

    setId();
  }, [audioOutputDeviceId, isAudioOutputDeviceAvailable]);

  const mediaErrorMessage = mediaErrorKind ? getMediaErrorMessage(mediaErrorKind, EMediaKind.audio) : null;

  const currentAudioInputDeviceId =
    audioInputDeviceId || mediaStream?.getAudioTracks()[0]?.getSettings().deviceId || null;

  const currentAudioOutputDeviceId = audioOutputDeviceId ?? getDefaultAudioOutputDeviceId(audioOutputDevices);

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
                    <Button
                      variant="contained"
                      size="large"
                      onClick={() => {
                        setMediaErrorKind(null);
                        setIsMediaRequestPaused(false);
                      }}
                    >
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
        <Button
          disabled={!mediaStream}
          variant={isMicrophoneEnabled ? 'contained' : 'outlined'}
          onClick={() => {
            setIsMicrophoneEnabled((c) => {
              const next = !c;
              localStorage.setItem(ELocalStorageKey.MicrophoneEnabled, String(next));
              return next;
            });
          }}
          startIcon={isMicrophoneEnabled ? <Mic /> : <MicOff />}
        >
          {isMicrophoneEnabled ? 'Микрофон включён' : 'Микрофон выключен'}
        </Button>
        <Typography variant="body2" textAlign="center"></Typography>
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
        audioInputDevices={audioInputDevices}
        audioOutputDevices={audioOutputDevices}
        audioInputDeviceId={currentAudioInputDeviceId}
        onAudioInputDeviceIdChange={handleAudioInputDeviceIdChange}
        audioOutputDeviceId={currentAudioOutputDeviceId}
        onAudioOutputDeviceIdChange={handleAudioOutputDeviceIdChange}
      />
    </Stack>
  );
};
