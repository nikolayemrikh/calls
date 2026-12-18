import { ETestId } from '@app/constant/testIds';
import { playMediaElement } from '@app/core/media/playMediaElement';
import { FC, useEffect, useRef } from 'react';

type TProps = {
  stream: MediaStream;
  sinkId: string | null;
  onPlaybackBlockedChange: (isBlocked: boolean) => void;
  onSinkError: (error: unknown) => void;
};

export const RemoteAudio: FC<TProps> = ({ stream, sinkId, onPlaybackBlockedChange, onSinkError }) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const onPlaybackBlockedChangeRef = useRef(onPlaybackBlockedChange);
  const onSinkErrorRef = useRef(onSinkError);

  useEffect(() => {
    onPlaybackBlockedChangeRef.current = onPlaybackBlockedChange;
    onSinkErrorRef.current = onSinkError;
  }, [onPlaybackBlockedChange, onSinkError]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.srcObject !== stream) audio.srcObject = stream;

    let isCleaned = false;

    const play = async () => {
      const isPlaying = await playMediaElement(audio);
      if (isCleaned) return;
      onPlaybackBlockedChangeRef.current(!isPlaying);
    };

    play();

    return () => {
      isCleaned = true;
    };
  }, [stream]);

  useEffect(
    () => () => {
      onPlaybackBlockedChangeRef.current(false);
    },
    []
  );

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio?.setSinkId || !sinkId) return;

    const applySinkId = async () => {
      try {
        await audio.setSinkId(sinkId);
      } catch (error) {
        onSinkErrorRef.current(error);
      }
    };

    applySinkId();
  }, [sinkId]);

  return <audio data-testid={ETestId.REMOTE_MEDIA} ref={audioRef} autoPlay playsInline />;
};
