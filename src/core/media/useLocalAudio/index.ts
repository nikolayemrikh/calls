import { ELocalStorageKey } from '@app/core/localStorage/constants';
import { EMediaErrorKind, EMediaKind } from '@app/core/media/enums';
import { getDefaultAudioOutputDeviceId } from '@app/core/media/getDefaultAudioOutputDeviceId';
import { getMediaErrorKind, isMediaErrorFatal } from '@app/core/media/getMediaErrorKind';
import { TMediaErrorMessage, getMediaErrorMessage } from '@app/core/media/getMediaErrorMessage';
import { getUserMedia } from '@app/core/media/getUserMedia';
import { useAudioDevices } from '@app/core/media/useAudioDevices';
import { captureException } from '@sentry/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const MEDIA_REQUEST_RETRY_INTERVAL_MS = 1000;

type TUseLocalAudio = {
  mediaStream: MediaStream | null;
  audioTrack: MediaStreamTrack | null;
  mediaErrorMessage: TMediaErrorMessage | null;
  retryMediaRequest: () => void;
  isMicrophoneEnabled: boolean;
  enableMicrophone: () => void;
  disableMicrophone: () => void;
  audioInputDevices: MediaDeviceInfo[];
  audioOutputDevices: MediaDeviceInfo[];
  currentAudioInputDeviceId: string | null;
  currentAudioOutputDeviceId: string | null;
  changeAudioInputDeviceId: (deviceId: string) => void;
  changeAudioOutputDeviceId: (deviceId: string) => void;
  audioSinkId: string | null;
  forgetAudioOutputDevice: () => void;
};

export const useLocalAudio = (isEnabled: boolean): TUseLocalAudio => {
  const [mediaStream, setMediaStream] = useState<MediaStream | null>(null);
  const [audioTrack, setAudioTrack] = useState<MediaStreamTrack | null>(null);
  const [mediaErrorKind, setMediaErrorKind] = useState<EMediaErrorKind | null>(null);
  const [isMediaRequestPaused, setIsMediaRequestPaused] = useState(false);
  const [hasLiveAudioTrack, setHasLiveAudioTrack] = useState(false);

  const [isMicrophoneEnabled, setIsMicrophoneEnabled] = useState(
    () => localStorage.getItem(ELocalStorageKey.MicrophoneEnabled) !== 'false'
  );
  const isMicrophoneEnabledRef = useRef(isMicrophoneEnabled);

  useEffect(() => {
    isMicrophoneEnabledRef.current = isMicrophoneEnabled;
  }, [isMicrophoneEnabled]);

  const localStream = useMemo(() => new MediaStream(), []);

  const applyTrack = useCallback(
    (track: MediaStreamTrack) => {
      track.enabled = isMicrophoneEnabledRef.current;
      track.addEventListener('ended', () => {
        if (localStream.getTracks().includes(track)) setHasLiveAudioTrack(false);
      });

      for (const previousTrack of localStream.getTracks()) {
        if (previousTrack === track) continue;
        localStream.removeTrack(previousTrack);
        previousTrack.stop();
      }
      localStream.addTrack(track);
      setAudioTrack(track);
    },
    [localStream]
  );

  useEffect(
    () => () => {
      for (const track of localStream.getTracks()) track.stop();
    },
    [localStream]
  );

  useEffect(() => {
    if (isEnabled) return;

    for (const track of localStream.getTracks()) {
      localStream.removeTrack(track);
      track.stop();
    }
    setMediaStream(null);
    setAudioTrack(null);
    setHasLiveAudioTrack(false);
  }, [isEnabled, localStream]);

  useEffect(() => {
    if (isMediaRequestPaused || hasLiveAudioTrack || !isEnabled) return;

    let isCleaned = false;
    let isRunning = false;
    let isDone = false;

    const requestMedia = async () => {
      if (isCleaned || isRunning || isDone) return;
      try {
        isRunning = true;

        let acquiredStream: MediaStream;
        try {
          acquiredStream = await getUserMedia({ video: false, audio: true });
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

        const acquiredTrack = acquiredStream.getAudioTracks()[0];
        if (isCleaned || !acquiredTrack) {
          for (const track of acquiredStream.getTracks()) track.stop();
          return;
        }

        isDone = true;
        window.clearInterval(interval);
        setMediaErrorKind(null);

        applyTrack(acquiredTrack);

        setMediaStream(localStream);
        setHasLiveAudioTrack(true);
      } finally {
        isRunning = false;
      }
    };

    requestMedia();

    const interval = window.setInterval(requestMedia, MEDIA_REQUEST_RETRY_INTERVAL_MS);

    return () => {
      isCleaned = true;
      window.clearInterval(interval);
    };
  }, [applyTrack, localStream, isMediaRequestPaused, hasLiveAudioTrack, isEnabled]);

  useEffect(() => {
    if (!mediaStream) return;

    for (const track of mediaStream.getAudioTracks()) {
      track.enabled = isMicrophoneEnabled;
    }
  }, [mediaStream, isMicrophoneEnabled]);

  const saveMicrophoneEnabled = useCallback((isEnabledNext: boolean) => {
    localStorage.setItem(ELocalStorageKey.MicrophoneEnabled, String(isEnabledNext));
    setIsMicrophoneEnabled(isEnabledNext);
  }, []);

  const enableMicrophone = useCallback(() => saveMicrophoneEnabled(true), [saveMicrophoneEnabled]);
  const disableMicrophone = useCallback(() => saveMicrophoneEnabled(false), [saveMicrophoneEnabled]);

  const retryMediaRequest = useCallback(() => {
    setMediaErrorKind(null);
    setIsMediaRequestPaused(false);
  }, []);

  const [audioInputDeviceId, setAudioInputDeviceId] = useState<string | null>(() =>
    localStorage.getItem(ELocalStorageKey.AudioInputDeviceId)
  );
  const [audioOutputDeviceId, setAudioOutputDeviceId] = useState<string | null>(() =>
    localStorage.getItem(ELocalStorageKey.AudioOutputDeviceId)
  );

  const changeAudioInputDeviceId = useCallback((deviceId: string) => {
    localStorage.setItem(ELocalStorageKey.AudioInputDeviceId, deviceId);
    setAudioInputDeviceId(deviceId);
  }, []);

  const changeAudioOutputDeviceId = useCallback((deviceId: string) => {
    localStorage.setItem(ELocalStorageKey.AudioOutputDeviceId, deviceId);
    setAudioOutputDeviceId(deviceId);
  }, []);

  const forgetAudioOutputDevice = useCallback(() => {
    localStorage.removeItem(ELocalStorageKey.AudioOutputDeviceId);
    setAudioOutputDeviceId(null);
  }, []);

  const { inputs: audioInputDevices, outputs: audioOutputDevices } = useAudioDevices(mediaStream !== null);
  const isAudioOutputDeviceAvailable = audioOutputDevices.some((device) => device.deviceId === audioOutputDeviceId);

  useEffect(() => {
    if (!audioInputDeviceId || !mediaStream) return;

    const currentTrack = mediaStream.getAudioTracks()[0];
    if (currentTrack?.getSettings().deviceId === audioInputDeviceId) return;

    let isCleaned = false;

    const applyDevice = async () => {
      let acquiredStream: MediaStream;
      try {
        acquiredStream = await getUserMedia({ video: false, audio: { deviceId: { exact: audioInputDeviceId } } });
      } catch (error) {
        captureException(new Error(`Failed to switch microphone: ${getMediaErrorKind(error)}`), {
          extra: { deviceId: audioInputDeviceId },
        });
        localStorage.removeItem(ELocalStorageKey.AudioInputDeviceId);
        if (!isCleaned) setAudioInputDeviceId(null);
        return;
      }

      const acquiredTrack = acquiredStream.getAudioTracks()[0];
      if (isCleaned || !acquiredTrack) {
        for (const track of acquiredStream.getTracks()) track.stop();
        return;
      }

      applyTrack(acquiredTrack);
    };

    applyDevice();

    return () => {
      isCleaned = true;
    };
  }, [audioInputDeviceId, mediaStream, applyTrack]);

  return {
    mediaStream,
    audioTrack,
    mediaErrorMessage: mediaErrorKind ? getMediaErrorMessage(mediaErrorKind, EMediaKind.audio) : null,
    retryMediaRequest,
    isMicrophoneEnabled,
    enableMicrophone,
    disableMicrophone,
    audioInputDevices,
    audioOutputDevices,
    currentAudioInputDeviceId: audioInputDeviceId || mediaStream?.getAudioTracks()[0]?.getSettings().deviceId || null,
    currentAudioOutputDeviceId: audioOutputDeviceId ?? getDefaultAudioOutputDeviceId(audioOutputDevices),
    changeAudioInputDeviceId,
    changeAudioOutputDeviceId,
    audioSinkId: isAudioOutputDeviceAvailable ? audioOutputDeviceId : null,
    forgetAudioOutputDevice,
  };
};
