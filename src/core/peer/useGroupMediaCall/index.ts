import { attachMediaConnection } from '@app/core/peer/attachMediaConnection';
import { CALL_RETRY_INTERVAL_MS } from '@app/core/peer/constants';
import { getPeerId } from '@app/core/peer/getPeerId';
import { getUsernameFromPeerId } from '@app/core/peer/getUsernameFromPeerId';
import { getUnavailablePeerId } from '@app/core/peer/useGroupMediaCall/helpers/getUnavailablePeerId';
import { isCallInitiator } from '@app/core/peer/useGroupMediaCall/helpers/isCallInitiator';
import { usePeerSignaling } from '@app/core/peer/usePeerSignaling';
import { MediaConnection } from 'peerjs';
import { useCallback, useEffect, useRef, useState } from 'react';

type TUseGroupMediaCallParams = {
  pagePrefix: string;
  currentUsername: string;
  memberUsernames: string[];
  mediaStream: MediaStream | null;
  isEnabled: boolean;
};

type TMemberConnection = {
  connection: MediaConnection;
  drop: () => void;
};

type TUseGroupMediaCall = {
  remoteStreams: Record<string, MediaStream>;
  getConnections: () => MediaConnection[];
};

const omitKey = <T>(record: Record<string, T>, key: string): Record<string, T> =>
  Object.fromEntries(Object.entries(record).filter(([recordKey]) => recordKey !== key));

export const useGroupMediaCall = ({
  pagePrefix,
  currentUsername,
  memberUsernames,
  mediaStream,
  isEnabled,
}: TUseGroupMediaCallParams): TUseGroupMediaCall => {
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
  const connectionsRef = useRef(new Map<string, TMemberConnection>());
  const memberUsernamesRef = useRef(memberUsernames);

  useEffect(() => {
    memberUsernamesRef.current = memberUsernames;
    for (const [username, { drop }] of connectionsRef.current) {
      if (!memberUsernames.includes(username)) drop();
    }
  }, [memberUsernames]);

  const attachConnection = useCallback((username: string, connection: MediaConnection) => {
    const connections = connectionsRef.current;
    const previous = connections.get(username);

    const drop = attachMediaConnection(connection, {
      onStream: (stream) => {
        if (connections.get(username)?.connection !== connection) return;
        setRemoteStreams((current) => ({ ...current, [username]: stream }));
      },
      onDrop: () => {
        if (connections.get(username)?.connection !== connection) return;
        connections.delete(username);
        setRemoteStreams((current) => omitKey(current, username));
      },
    });

    connections.set(username, { connection, drop });
    if (previous && previous.connection !== connection) previous.drop();
  }, []);

  const dropAll = useCallback(() => {
    for (const { drop } of [...connectionsRef.current.values()]) drop();
  }, []);

  const handleCall = useCallback(
    (connection: MediaConnection) => {
      const username = getUsernameFromPeerId(pagePrefix, connection.peer);
      if (!username || !memberUsernamesRef.current.includes(username)) {
        console.debug('call from a non-member rejected', connection.peer);
        connection.close();
        return;
      }
      connection.answer(mediaStream ?? undefined);
      attachConnection(username, connection);
    },
    [pagePrefix, mediaStream, attachConnection]
  );

  const handlePeerUnavailable = useCallback(
    (errorMessage: string) => {
      const peerId = getUnavailablePeerId(errorMessage);
      if (!peerId) return;
      const memberConnection = connectionsRef.current.get(getUsernameFromPeerId(pagePrefix, peerId));
      if (memberConnection && !memberConnection.connection.open) memberConnection.drop();
    },
    [pagePrefix]
  );

  const peer = usePeerSignaling({
    peerId: getPeerId(pagePrefix, currentUsername),
    isEnabled: isEnabled && mediaStream !== null,
    onCall: handleCall,
    onPeerUnavailable: handlePeerUnavailable,
    onPeerLost: dropAll,
  });

  useEffect(() => {
    if (!peer || !mediaStream) return;

    const callMembers = () => {
      if (peer.disconnected) return;
      for (const username of memberUsernamesRef.current) {
        if (!isCallInitiator(currentUsername, username)) continue;
        if (connectionsRef.current.has(username)) continue;

        const connection: MediaConnection | undefined = peer.call(getPeerId(pagePrefix, username), mediaStream);
        if (!connection) continue;

        console.debug('connection created', connection.peer);
        attachConnection(username, connection);
      }
    };

    callMembers();
    const interval = window.setInterval(callMembers, CALL_RETRY_INTERVAL_MS);

    return () => {
      window.clearInterval(interval);
    };
  }, [peer, mediaStream, pagePrefix, currentUsername, attachConnection]);

  const getConnections = useCallback(
    () => [...connectionsRef.current.values()].map(({ connection }) => connection),
    []
  );

  return { remoteStreams, getConnections };
};
