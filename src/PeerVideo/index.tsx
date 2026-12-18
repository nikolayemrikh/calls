import { ETestId } from '@app/constant/testIds';
import { ELocalStorageKey } from '@app/core/localStorage/constants';
import { EMediaErrorKind, EMediaKind } from '@app/core/media/enums';
import { getMediaErrorKind, isMediaErrorFatal } from '@app/core/media/getMediaErrorKind';
import { getMediaErrorMessage } from '@app/core/media/getMediaErrorMessage';
import { getUserMedia } from '@app/core/media/getUserMedia';
import { playMediaElement } from '@app/core/media/playMediaElement';
import { getPeerId } from '@app/core/peer/getPeerId';
import { useMediaCall } from '@app/core/peer/useMediaCall';
import { useTabClaim } from '@app/core/peer/useTabClaim';
import { FlipCameraIos } from '@mui/icons-material';
import { Button, Card, IconButton, Stack, Typography } from '@mui/material';
import { captureException } from '@sentry/react';
import copy from 'copy-to-clipboard';
import { FC, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { v7 as uuid } from 'uuid';

const PAGE_PREFIX = 'peer-chat';

export const PeerVideo: FC = () => {
  const { username: hostUsername } = useParams();
  if (!hostUsername) throw new Error('hostUsername is required');

  const currentUsername = useMemo(() => {
    const storedUsername = localStorage.getItem(ELocalStorageKey.Username);
    if (storedUsername) return storedUsername;
    const randomUsername = uuid();
    localStorage.setItem(ELocalStorageKey.Username, randomUsername);
    return randomUsername;
  }, []);

  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const loopbackVideoRef = useRef<HTMLVideoElement>(null);

  const handleRemoteStream = useCallback(async (stream: MediaStream) => {
    const video = videoRef.current;
    if (!video) return;
    video.srcObject = stream;
    const isPlaying = await playMediaElement(video);
    if (video.srcObject !== stream) return;
    setIsPlaybackBlocked(!isPlaying);
  }, []);

  const handleRemoteStreamEnd = useCallback(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const [mediaStream, setMediaStream] = useState<MediaStream | null>(null);

  const { isActiveInAnotherTab, activateInThisTab } = useTabClaim(getPeerId(PAGE_PREFIX, currentUsername));

  const { activeConnectionRef, remotePeerId } = useMediaCall({
    pagePrefix: PAGE_PREFIX,
    currentUsername,
    hostUsername,
    mediaStream,
    isEnabled: !isActiveInAnotherTab,
    onRemoteStream: handleRemoteStream,
    onRemoteStreamEnd: handleRemoteStreamEnd,
  });
  const isOtherUserConnected = remotePeerId !== null;

  const localStream = useMemo(() => new MediaStream(), []);

  const applyTrack = useCallback(
    async (track: MediaStreamTrack) => {
      const { kind } = track;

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

  const [isPlaybackBlocked, setIsPlaybackBlocked] = useState(false);
  const [mediaErrorKind, setMediaErrorKind] = useState<EMediaErrorKind | null>(null);
  const [isMediaRequestPaused, setIsMediaRequestPaused] = useState(false);

  const [facingMode, setFacingMode] = useState('user');

  useEffect(() => {
    if (!isActiveInAnotherTab) return;

    for (const track of localStream.getTracks()) {
      localStream.removeTrack(track);
      track.stop();
    }
    setMediaStream(null);
  }, [isActiveInAnotherTab, localStream]);

  useEffect(() => {
    if (isMediaRequestPaused || isActiveInAnotherTab) return;

    let isCleaned = false;
    let isRunning = false;
    let isDone = false;

    const requestMedia = async () => {
      if (isCleaned || isRunning || isDone) return;
      try {
        isRunning = true;

        const isAudioNeeded = localStream.getAudioTracks().length === 0;

        let ms: MediaStream;
        try {
          // Только ideal: min/max — это жёсткие требования, и камера, которая их не тянет
          // (фронталка бюджетного телефона, урезанный WebView), отвечает OverconstrainedError.
          ms = await getUserMedia({
            video: {
              width: { ideal: 1920 },
              height: { ideal: 1080 },
              frameRate: { ideal: 60 },
              facingMode: facingMode,
            },
            audio: isAudioNeeded,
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

        const videoTrack = ms.getVideoTracks()[0];
        if (isCleaned || !videoTrack) {
          ms.getTracks().forEach((track) => track.stop());
          return;
        }

        isDone = true;
        window.clearInterval(interval);
        setMediaErrorKind(null);

        const audioTrack = ms.getAudioTracks()[0];
        if (audioTrack) await applyTrack(audioTrack);
        await applyTrack(videoTrack);

        if (loopbackVideoRef.current) {
          loopbackVideoRef.current.srcObject = new MediaStream([videoTrack]);
        }

        setMediaStream(localStream);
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
  }, [facingMode, applyTrack, localStream, isMediaRequestPaused, isActiveInAnotherTab]);

  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);

  const changeSize = useCallback((container: HTMLDivElement) => {
    const { width: containerWidth, height: containerHeight } = container.getBoundingClientRect();

    let width: number;
    let height: number;

    width = containerWidth;
    height = containerHeight;

    setWidth(width);
    setHeight(height);
  }, []);

  useEffect(() => {
    if (!containerRef.current) return;

    const container = containerRef.current;
    changeSize(container);

    const observer = new ResizeObserver(() => {
      changeSize(container);
    });

    observer.observe(container);

    return () => observer.disconnect();
  }, [changeSize]);

  const mediaErrorMessage = mediaErrorKind ? getMediaErrorMessage(mediaErrorKind, EMediaKind.videoAndAudio) : null;

  return (
    <Stack direction="column" flexGrow={1} gap={2} height="100%" position="relative">
      <Stack direction="column" width="100%" height="100%" ref={containerRef} position="absolute" zIndex={1}>
        <video data-testid={ETestId.REMOTE_MEDIA} ref={videoRef} autoPlay playsInline style={{ width, height }} />
        <video
          ref={loopbackVideoRef}
          autoPlay
          playsInline
          muted
          style={{
            width: 100,
            height: 100,
            position: 'absolute',
            bottom: 10,
            left: 10,
            transform: facingMode === 'user' ? 'scaleX(-1)' : undefined,
          }}
        />
        <IconButton
          onClick={() => {
            setFacingMode((c) => (c === 'user' ? 'environment' : 'user'));
          }}
          sx={{ position: 'absolute', bottom: 10, right: 10 }}
        >
          <FlipCameraIos />
        </IconButton>
      </Stack>

      {!isOtherUserConnected && currentUsername === hostUsername && (
        <Stack
          direction="column"
          flexGrow={1}
          gap={4}
          alignItems="center"
          justifyContent="center"
          zIndex={2}
          padding={2}
        >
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
        </Stack>
      )}

      {mediaErrorMessage && (
        <Stack
          direction="column"
          flexGrow={1}
          gap={4}
          alignItems="center"
          justifyContent="center"
          zIndex={3}
          padding={2}
        >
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
      )}

      {isActiveInAnotherTab && (
        <Stack
          direction="column"
          flexGrow={1}
          gap={4}
          alignItems="center"
          justifyContent="center"
          zIndex={4}
          padding={2}
        >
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
      )}

      {isPlaybackBlocked && (
        <Stack
          direction="row"
          justifyContent="center"
          zIndex={3}
          padding={2}
          position="absolute"
          bottom={80}
          left={0}
          right={0}
        >
          <Button
            variant="contained"
            size="large"
            onClick={async () => {
              const video = videoRef.current;
              if (!video) return;
              setIsPlaybackBlocked(!(await playMediaElement(video)));
            }}
          >
            Нажмите, чтобы включить звук
          </Button>
        </Stack>
      )}
    </Stack>
  );
};
