import { CALL_TIMEOUT_MS, ICE_DISCONNECTED_TIMEOUT_MS } from '@app/core/peer/constants';
import { captureException } from '@sentry/react';
import { BaseConnectionErrorType, MediaConnection } from 'peerjs';

const EXPECTED_CONNECTION_ERROR_TYPES = new Set<string>([
  BaseConnectionErrorType.NegotiationFailed,
  BaseConnectionErrorType.ConnectionClosed,
]);

type TAttachMediaConnectionHandlers = {
  onStream: (stream: MediaStream) => void;
  onDrop: () => void;
};

export const attachMediaConnection = (
  connection: MediaConnection,
  { onStream, onDrop }: TAttachMediaConnectionHandlers
): (() => void) => {
  let iceDisconnectedTimeout: number | null = null;
  let isDropped = false;

  const drop = () => {
    window.clearTimeout(callTimeout);
    if (iceDisconnectedTimeout) window.clearTimeout(iceDisconnectedTimeout);
    connection.close();

    if (isDropped) return;
    isDropped = true;
    onDrop();
  };

  const callTimeout = window.setTimeout(() => {
    console.debug('media connection timed out', connection.peer);
    drop();
  }, CALL_TIMEOUT_MS);

  connection.on('stream', (stream) => {
    console.debug('media connection stream', connection.peer);
    window.clearTimeout(callTimeout);
    onStream(stream);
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

  return drop;
};
