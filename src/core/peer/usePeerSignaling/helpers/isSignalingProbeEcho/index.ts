import { ServerMessageType } from 'peerjs';

export const isSignalingProbeEcho = (message: unknown, peerId: string): boolean =>
  typeof message === 'object' &&
  message !== null &&
  'type' in message &&
  message.type === ServerMessageType.Leave &&
  'src' in message &&
  message.src === peerId;
