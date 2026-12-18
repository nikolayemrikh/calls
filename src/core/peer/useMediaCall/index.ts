import { getPeerId } from '@app/core/peer/getPeerId';
import { getPeerToken } from '@app/core/peer/getPeerToken';
import { getRTCConfig } from '@app/core/peer/getRTCConfig';
import {
  CALL_RETRY_INTERVAL_MS,
  CALL_TIMEOUT_MS,
  ICE_DISCONNECTED_TIMEOUT_MS,
  RECONNECT_DELAY_MS,
  RECREATE_INTERVAL_MS,
  SIGNALING_CHECK_TIMEOUT_MS,
  SIGNALING_PROBE_INTERVAL_MS,
  SIGNALING_READY_TIMEOUT_MS,
  TAB_CLAIM_MESSAGE_TYPE,
} from '@app/core/peer/useMediaCall/constants';
import { getNetworkConnection } from '@app/core/peer/useMediaCall/helpers/getNetworkConnection';
import { isSignalingProbeEcho } from '@app/core/peer/useMediaCall/helpers/isSignalingProbeEcho';
import { isTabClaimFromAnotherTab } from '@app/core/peer/useMediaCall/helpers/isTabClaimFromAnotherTab';
import { captureException } from '@sentry/react';
import Peer, {
  BaseConnectionErrorType,
  MediaConnection,
  PeerErrorType,
  ServerMessageType,
  SocketEventType,
} from 'peerjs';
import { RefObject, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuid } from 'uuid';

const EXPECTED_PEER_ERROR_TYPES = new Set<string>([
  PeerErrorType.Network,
  PeerErrorType.SocketClosed,
  PeerErrorType.SocketError,
  PeerErrorType.UnavailableID,
]);

const EXPECTED_CONNECTION_ERROR_TYPES = new Set<string>([
  BaseConnectionErrorType.NegotiationFailed,
  BaseConnectionErrorType.ConnectionClosed,
]);

type TUseMediaCallParams = {
  pagePrefix: string;
  currentUsername: string;
  hostUsername: string;
  mediaStream: MediaStream | null;
  onRemoteStream: (stream: MediaStream) => void;
  onRemoteStreamEnd: () => void;
};

type TUseMediaCall = {
  activeConnectionRef: RefObject<MediaConnection | null>;
  remotePeerId: string | null;
  isActiveInAnotherTab: boolean;
  activateInThisTab: () => void;
};

export const useMediaCall = ({
  pagePrefix,
  currentUsername,
  hostUsername,
  mediaStream,
  onRemoteStream,
  onRemoteStreamEnd,
}: TUseMediaCallParams): TUseMediaCall => {
  const [peer, setPeer] = useState<Peer | null>(null);
  const [remotePeerId, setRemotePeerId] = useState<string | null>(null);
  const [isActiveInAnotherTab, setIsActiveInAnotherTab] = useState(false);
  const activeConnectionRef = useRef<MediaConnection | null>(null);
  const dropActiveConnectionRef = useRef<(() => void) | null>(null);

  const onRemoteStreamRef = useRef(onRemoteStream);
  const onRemoteStreamEndRef = useRef(onRemoteStreamEnd);

  useEffect(() => {
    onRemoteStreamRef.current = onRemoteStream;
    onRemoteStreamEndRef.current = onRemoteStreamEnd;
  }, [onRemoteStream, onRemoteStreamEnd]);

  const tabId = useMemo(() => uuid(), []);
  const currentPeerId = getPeerId(pagePrefix, currentUsername);

  useEffect(() => {
    if (isActiveInAnotherTab) return;

    const channel = new BroadcastChannel(currentPeerId);
    channel.onmessage = (event: MessageEvent<unknown>) => {
      if (isTabClaimFromAnotherTab(event.data, tabId)) setIsActiveInAnotherTab(true);
    };
    channel.postMessage({ type: TAB_CLAIM_MESSAGE_TYPE, tabId });

    return () => {
      channel.close();
    };
  }, [currentPeerId, tabId, isActiveInAnotherTab]);

  const activateInThisTab = useCallback(() => {
    setIsActiveInAnotherTab(false);
  }, []);

  const attachConnection = useCallback((connection: MediaConnection) => {
    const previousConnection = activeConnectionRef.current;
    activeConnectionRef.current = connection;
    if (previousConnection && previousConnection !== connection) previousConnection.close();

    let iceDisconnectedTimeout: number | null = null;

    const drop = () => {
      window.clearTimeout(callTimeout);
      if (iceDisconnectedTimeout) window.clearTimeout(iceDisconnectedTimeout);
      connection.close();

      if (activeConnectionRef.current !== connection) return;
      activeConnectionRef.current = null;
      dropActiveConnectionRef.current = null;
      setRemotePeerId(null);
      onRemoteStreamEndRef.current();
    };

    dropActiveConnectionRef.current = drop;

    const callTimeout = window.setTimeout(() => {
      console.debug('media connection timed out', connection.peer);
      drop();
    }, CALL_TIMEOUT_MS);

    connection.on('stream', (stream) => {
      console.debug('media connection stream', connection.peer);
      window.clearTimeout(callTimeout);
      if (activeConnectionRef.current !== connection) return;
      setRemotePeerId(connection.peer);
      onRemoteStreamRef.current(stream);
    });

    connection.on('iceStateChanged', (state) => {
      console.debug('media connection ice state', state, connection.peer);
      if (state === 'disconnected') {
        if (iceDisconnectedTimeout) return;
        iceDisconnectedTimeout = window.setTimeout(drop, ICE_DISCONNECTED_TIMEOUT_MS);
        return;
      }
      if (iceDisconnectedTimeout && (state === 'connected' || state === 'completed')) {
        window.clearTimeout(iceDisconnectedTimeout);
        iceDisconnectedTimeout = null;
      }
    });

    connection.on('close', () => {
      console.debug('media connection closed', connection.peer);
      drop();
    });

    connection.on('error', (err) => {
      if (!EXPECTED_CONNECTION_ERROR_TYPES.has(err.type)) {
        captureException(new Error(`Media connection error: ${err.message}`), {
          extra: { ...err },
        });
      }
      console.debug('media connection error', connection.peer);
      drop();
    });
  }, []);

  useEffect(() => {
    if (!mediaStream || isActiveInAnotherTab) return;

    let currentPeer: Peer | null = null;
    let isCleaned = false;
    let recreateInterval: number | null = null;
    let reconnectTimeout: number | null = null;
    let probeInterval: number | null = null;
    let probeTimeout: number | null = null;

    const startRecreate = () => {
      if (recreateInterval) return;
      recreateInterval = window.setInterval(() => {
        if (currentPeer) return;
        console.debug('Trying to recreate peer');
        currentPeer = createPeer();
      }, RECREATE_INTERVAL_MS);
    };
    const stopRecreate = () => {
      if (!recreateInterval) return;
      window.clearInterval(recreateInterval);
      recreateInterval = null;
    };

    const stopReconnect = () => {
      if (!reconnectTimeout) return;
      window.clearTimeout(reconnectTimeout);
      reconnectTimeout = null;
    };

    const stopProbe = () => {
      if (probeInterval) window.clearInterval(probeInterval);
      if (probeTimeout) window.clearTimeout(probeTimeout);
      probeInterval = null;
      probeTimeout = null;
    };

    const probeSignaling = (peer: Peer, timeout: { ms: number; onTimeout: () => void } | null) => {
      stopProbe();
      const sendProbe = () => {
        peer.socket.send({ type: ServerMessageType.Leave, dst: currentPeerId });
      };
      sendProbe();
      probeInterval = window.setInterval(sendProbe, SIGNALING_PROBE_INTERVAL_MS);
      if (!timeout) return;
      probeTimeout = window.setTimeout(() => {
        stopProbe();
        timeout.onTimeout();
      }, timeout.ms);
    };

    const markSignalingReady = (peer: Peer) => {
      if (isCleaned || peer !== currentPeer) return;
      stopProbe();
      stopReconnect();
      stopRecreate();
      setPeer(peer);
    };

    const failPeer = (peer: Peer) => {
      if (isCleaned || peer !== currentPeer) return;
      currentPeer = null;
      stopReconnect();
      stopProbe();
      setPeer(null);
      try {
        peer.destroy();
      } catch {
        //
      }
      dropActiveConnectionRef.current?.();
      startRecreate();
    };

    const reconnect = (peer: Peer) => {
      stopReconnect();
      try {
        peer.reconnect();
      } catch {
        failPeer(peer);
        return;
      }
      probeSignaling(peer, null);
    };

    const scheduleReconnect = (peer: Peer) => {
      stopReconnect();
      reconnectTimeout = window.setTimeout(() => {
        reconnectTimeout = null;
        if (isCleaned || peer !== currentPeer || peer.open) return;
        reconnect(peer);
      }, RECONNECT_DELAY_MS);
    };

    const disconnectStalePeer = (peer: Peer) => {
      if (isCleaned || peer !== currentPeer || peer.disconnected) return;
      console.debug('signaling connection is stale');
      peer.disconnect();
    };

    const checkSignaling = () => {
      const peer = currentPeer;
      if (!peer || peer.destroyed) return;
      if (peer.disconnected) {
        reconnect(peer);
        return;
      }
      probeSignaling(peer, { ms: SIGNALING_CHECK_TIMEOUT_MS, onTimeout: () => disconnectStalePeer(peer) });
    };

    const createPeer = () => {
      const peer = new Peer(currentPeerId, {
        host: import.meta.env.VITE_PEERJS_SERVER_HOST,
        port: Number(import.meta.env.VITE_PEERJS_SERVER_PORT),
        secure: true,
        token: getPeerToken(),
        config: getRTCConfig(),
      });

      peer.socket.on(SocketEventType.Message, (message: unknown) => {
        if (isSignalingProbeEcho(message, currentPeerId)) markSignalingReady(peer);
      });

      peer.on('open', () => {
        console.debug('peer opened', peer.id);
        markSignalingReady(peer);
      });

      peer.on('call', (connection) => {
        console.debug('connection received', connection.peer);
        connection.answer(mediaStream);
        attachConnection(connection);
      });

      peer.on('error', (error) => {
        console.debug('error', error);

        if (error.type === PeerErrorType.PeerUnavailable) {
          if (!activeConnectionRef.current?.open) dropActiveConnectionRef.current?.();
          return;
        }

        if (EXPECTED_PEER_ERROR_TYPES.has(error.type)) return;

        captureException(new Error(`Сonnection error: ${error.message}`), {
          extra: { ...error },
        });
      });

      peer.on('disconnected', (connectionId) => {
        console.debug('disconnected', connectionId);
        if (isCleaned || peer !== currentPeer) return;
        stopProbe();
        setPeer(null);
        scheduleReconnect(peer);
      });

      peer.on('close', () => {
        console.debug('closed');
        failPeer(peer);
      });

      probeSignaling(peer, { ms: SIGNALING_READY_TIMEOUT_MS, onTimeout: () => failPeer(peer) });

      return peer;
    };

    const handleBeforeUnload = () => {
      currentPeer?.destroy();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') checkSignaling();
    };
    const networkConnection = getNetworkConnection();

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('online', checkSignaling);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    networkConnection?.addEventListener('change', checkSignaling);

    currentPeer = createPeer();

    return () => {
      isCleaned = true;
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('online', checkSignaling);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      networkConnection?.removeEventListener('change', checkSignaling);
      stopRecreate();
      stopReconnect();
      stopProbe();
      try {
        currentPeer?.destroy();
      } catch {
        //
      }
      dropActiveConnectionRef.current?.();
      currentPeer = null;
      setPeer(null);
    };
  }, [currentPeerId, mediaStream, isActiveInAnotherTab, attachConnection]);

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

  return { activeConnectionRef, remotePeerId, isActiveInAnotherTab, activateInThisTab };
};
