import { attachMediaConnection } from '@app/core/peer/attachMediaConnection';
import { CALL_RETRY_INTERVAL_MS } from '@app/core/peer/constants';
import { getPeerId } from '@app/core/peer/getPeerId';
import { usePeerSignaling } from '@app/core/peer/usePeerSignaling';
import { MediaConnection } from 'peerjs';
import { RefObject, useCallback, useEffect, useRef, useState } from 'react';

type TUseMediaCallParams = {
  pagePrefix: string;
  currentUsername: string;
  hostUsername: string;
  mediaStream: MediaStream | null;
  isEnabled: boolean;
  onRemoteStream: (stream: MediaStream) => void;
  onRemoteStreamEnd: () => void;
};

type TUseMediaCall = {
  activeConnectionRef: RefObject<MediaConnection | null>;
  remotePeerId: string | null;
};

export const useMediaCall = ({
  pagePrefix,
  currentUsername,
  hostUsername,
  mediaStream,
  isEnabled,
  onRemoteStream,
  onRemoteStreamEnd,
}: TUseMediaCallParams): TUseMediaCall => {
  const [remotePeerId, setRemotePeerId] = useState<string | null>(null);
  const activeConnectionRef = useRef<MediaConnection | null>(null);
  const dropActiveConnectionRef = useRef<(() => void) | null>(null);

  const onRemoteStreamRef = useRef(onRemoteStream);
  const onRemoteStreamEndRef = useRef(onRemoteStreamEnd);

  useEffect(() => {
    onRemoteStreamRef.current = onRemoteStream;
    onRemoteStreamEndRef.current = onRemoteStreamEnd;
  }, [onRemoteStream, onRemoteStreamEnd]);

  const attachConnection = useCallback((connection: MediaConnection) => {
    const previousConnection = activeConnectionRef.current;
    activeConnectionRef.current = connection;
    if (previousConnection && previousConnection !== connection) previousConnection.close();

    dropActiveConnectionRef.current = attachMediaConnection(connection, {
      onStream: (stream) => {
        if (activeConnectionRef.current !== connection) return;
        setRemotePeerId(connection.peer);
        onRemoteStreamRef.current(stream);
      },
      onDrop: () => {
        if (activeConnectionRef.current !== connection) return;
        activeConnectionRef.current = null;
        dropActiveConnectionRef.current = null;
        setRemotePeerId(null);
        onRemoteStreamEndRef.current();
      },
    });
  }, []);

  const handleCall = useCallback(
    (connection: MediaConnection) => {
      connection.answer(mediaStream ?? undefined);
      attachConnection(connection);
    },
    [mediaStream, attachConnection]
  );

  const handlePeerUnavailable = useCallback(() => {
    if (!activeConnectionRef.current?.open) dropActiveConnectionRef.current?.();
  }, []);

  const handlePeerLost = useCallback(() => {
    dropActiveConnectionRef.current?.();
  }, []);

  const peer = usePeerSignaling({
    peerId: getPeerId(pagePrefix, currentUsername),
    isEnabled: isEnabled && mediaStream !== null,
    onCall: handleCall,
    onPeerUnavailable: handlePeerUnavailable,
    onPeerLost: handlePeerLost,
  });

  useEffect(() => {
    if (!peer || !mediaStream) return;
    if (currentUsername === hostUsername) return;

    const hostPeerId = getPeerId(pagePrefix, hostUsername);

    const callHost = () => {
      if (peer.disconnected || activeConnectionRef.current) return;
      const connection: MediaConnection | undefined = peer.call(hostPeerId, mediaStream);
      if (!connection) return;

      console.debug('connection created', connection.peer);
      attachConnection(connection);
    };

    callHost();
    const interval = window.setInterval(callHost, CALL_RETRY_INTERVAL_MS);

    return () => {
      window.clearInterval(interval);
    };
  }, [peer, mediaStream, pagePrefix, hostUsername, currentUsername, attachConnection]);

  return { activeConnectionRef, remotePeerId };
};
