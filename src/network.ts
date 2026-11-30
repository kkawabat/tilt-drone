import { DataChannelConfig, WebRTCNetworkEngineConfig } from 'gamework';

// Replaced at build time by Vite's `define`; empty in dev unless .env sets it.
declare const __SIGNALING_SERVER_URL__: string;

/** Fully reliable on purpose. See vendor/gamework/examples/shared/network-config.ts. */
export const DATA_CHANNEL_CONFIG: DataChannelConfig = { ordered: true };

/**
 * TURN credentials arrive from the signaling server with ROOM_CREATED /
 * ROOM_JOINED, so nothing secret is baked into this public bundle.
 * `dialPolicy: 'host'` makes a phone dial only the display, which is what makes
 * the session a real star rather than star routing over a mesh.
 */
export function createNetworkConfig(): WebRTCNetworkEngineConfig {
  const url = typeof __SIGNALING_SERVER_URL__ === 'string' ? __SIGNALING_SERVER_URL__ : '';
  return {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
    ],
    signalingServerUrl: url || 'ws://localhost:8080',
    dialPolicy: 'host',
  };
}
