type TE2EMediaControls = {
  isPlayBlocked: boolean;
  nextPlayRejectDelayMs: number | null;
  getUserMediaErrorName: string | null;
};

declare global {
  interface Window {
    __e2e: {
      sockets: WebSocket[];
      peerConnections: RTCPeerConnection[];
      media: TE2EMediaControls;
    };
  }
}

export type TBrowserPatchArgs = {
  signalingPort: number;
  proxyPort: number;
  username: string;
};

export const browserPatch = ({ signalingPort, proxyPort, username }: TBrowserPatchArgs) => {
  localStorage.setItem('username', username);

  const OriginalWebSocket = window.WebSocket;
  const sockets: WebSocket[] = [];
  class SignalingProxyWebSocket extends OriginalWebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      const parsed = new URL(url);
      if (parsed.port === String(signalingPort)) {
        parsed.protocol = 'ws:';
        parsed.hostname = '127.0.0.1';
        parsed.port = String(proxyPort);
      }
      super(parsed.toString(), protocols);
      sockets.push(this);
    }
  }
  window.WebSocket = SignalingProxyWebSocket;

  const OriginalRTCPeerConnection = window.RTCPeerConnection;
  const peerConnections: RTCPeerConnection[] = [];
  class DirectRTCPeerConnection extends OriginalRTCPeerConnection {
    constructor(config?: RTCConfiguration) {
      super({ ...config, iceServers: [], iceTransportPolicy: 'all' });
      peerConnections.push(this);
    }
  }
  window.RTCPeerConnection = DirectRTCPeerConnection;

  const createPlayBlockedError = () => new DOMException('Playback is blocked', 'NotAllowedError');
  const originalPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
    const { media } = window.__e2e;
    if (media.isPlayBlocked) return Promise.reject(createPlayBlockedError());
    const rejectDelayMs = media.nextPlayRejectDelayMs;
    if (rejectDelayMs === null) return originalPlay.call(this);
    window.__e2e.media = { ...media, nextPlayRejectDelayMs: null };
    return new Promise<void>((_, reject) => {
      window.setTimeout(() => reject(createPlayBlockedError()), rejectDelayMs);
    });
  };

  const { mediaDevices } = navigator;
  const originalGetUserMedia = mediaDevices.getUserMedia.bind(mediaDevices);
  mediaDevices.getUserMedia = (constraints?: MediaStreamConstraints) => {
    const { getUserMediaErrorName } = window.__e2e.media;
    if (getUserMediaErrorName) return Promise.reject(new DOMException('Device is unavailable', getUserMediaErrorName));
    return originalGetUserMedia(constraints);
  };

  window.__e2e = {
    sockets,
    peerConnections,
    media: { isPlayBlocked: false, nextPlayRejectDelayMs: null, getUserMediaErrorName: null },
  };
};
