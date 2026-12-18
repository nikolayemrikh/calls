import { captureException } from '@sentry/react';
import { MediaConnection } from 'peerjs';
import { useEffect } from 'react';

export const useSentAudioTrack = (audioTrack: MediaStreamTrack | null, getConnections: () => MediaConnection[]) => {
  useEffect(() => {
    if (!audioTrack) return;

    const replaceSentTrack = async (connection: MediaConnection) => {
      const sender = connection.peerConnection?.getSenders().find((s) => s.track?.kind === audioTrack.kind);
      if (!sender || sender.track === audioTrack) return;
      try {
        await sender.replaceTrack(audioTrack);
      } catch (error) {
        captureException(new Error(`Failed to replace sent audio track: ${String(error)}`));
      }
    };

    for (const connection of getConnections()) replaceSentTrack(connection);
  }, [audioTrack, getConnections]);
};
