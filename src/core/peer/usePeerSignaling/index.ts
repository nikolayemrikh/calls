import {
  RECONNECT_DELAY_MS,
  RECREATE_INTERVAL_MS,
  SIGNALING_CHECK_TIMEOUT_MS,
  SIGNALING_PROBE_INTERVAL_MS,
  SIGNALING_READY_TIMEOUT_MS,
} from '@app/core/peer/constants';
import { getPeerToken } from '@app/core/peer/getPeerToken';
import { getRTCConfig } from '@app/core/peer/getRTCConfig';
import { getNetworkConnection } from '@app/core/peer/usePeerSignaling/helpers/getNetworkConnection';
import { isSignalingProbeEcho } from '@app/core/peer/usePeerSignaling/helpers/isSignalingProbeEcho';
import { captureException } from '@sentry/react';
import Peer, { MediaConnection, PeerErrorType, ServerMessageType, SocketEventType } from 'peerjs';
import { useEffect, useRef, useState } from 'react';

const EXPECTED_PEER_ERROR_TYPES = new Set<string>([
  PeerErrorType.Network,
  PeerErrorType.SocketClosed,
  PeerErrorType.SocketError,
  PeerErrorType.UnavailableID,
]);

type TUsePeerSignalingParams = {
  peerId: string;
  isEnabled: boolean;
  onCall: (connection: MediaConnection) => void;
  onPeerUnavailable: (errorMessage: string) => void;
  onPeerLost: () => void;
};

export const usePeerSignaling = ({
  peerId,
  isEnabled,
  onCall,
  onPeerUnavailable,
  onPeerLost,
}: TUsePeerSignalingParams): Peer | null => {
  const [readyPeer, setReadyPeer] = useState<Peer | null>(null);

  const onCallRef = useRef(onCall);
  const onPeerUnavailableRef = useRef(onPeerUnavailable);
  const onPeerLostRef = useRef(onPeerLost);

  useEffect(() => {
    onCallRef.current = onCall;
    onPeerUnavailableRef.current = onPeerUnavailable;
    onPeerLostRef.current = onPeerLost;
  }, [onCall, onPeerUnavailable, onPeerLost]);

  useEffect(() => {
    if (!isEnabled) return;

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
        peer.socket.send({ type: ServerMessageType.Leave, dst: peerId });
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
      setReadyPeer(peer);
    };

    const failPeer = (peer: Peer) => {
      if (isCleaned || peer !== currentPeer) return;
      currentPeer = null;
      stopReconnect();
      stopProbe();
      setReadyPeer(null);
      try {
        peer.destroy();
      } catch {
        console.debug('peer destroy failed');
      }
      onPeerLostRef.current();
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
      const peer = new Peer(peerId, {
        host: import.meta.env.VITE_PEERJS_SERVER_HOST,
        port: Number(import.meta.env.VITE_PEERJS_SERVER_PORT),
        secure: true,
        token: getPeerToken(),
        config: getRTCConfig(),
      });

      peer.socket.on(SocketEventType.Message, (message: unknown) => {
        if (isSignalingProbeEcho(message, peerId)) markSignalingReady(peer);
      });

      peer.on('open', () => {
        console.debug('peer opened', peer.id);
        markSignalingReady(peer);
      });

      peer.on('call', (connection) => {
        console.debug('connection received', connection.peer);
        if (isCleaned || peer !== currentPeer) {
          connection.close();
          return;
        }
        onCallRef.current(connection);
      });

      peer.on('error', (error) => {
        console.debug('error', error);

        if (error.type === PeerErrorType.PeerUnavailable) {
          if (!isCleaned && peer === currentPeer) onPeerUnavailableRef.current(error.message);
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
        setReadyPeer(null);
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
        console.debug('peer destroy failed');
      }
      onPeerLostRef.current();
      currentPeer = null;
      setReadyPeer(null);
    };
  }, [peerId, isEnabled]);

  return readyPeer;
};
