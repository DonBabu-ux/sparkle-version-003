import { useEffect, useRef, useCallback } from 'react';
import api from '../api/api';

const DEFAULT_ICE_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

/**
 * Fetches dynamic STUN/TURN ICE servers from `/api/calls/ice-servers`
 * and caches them in a ref so WebRTC peer connections use TURN when configured.
 */
export function useIceServers() {
  const iceConfigRef = useRef<RTCConfiguration>(DEFAULT_ICE_CONFIG);
  const fetchedAtRef = useRef<number>(0);

  const refreshIceServers = useCallback(async (): Promise<RTCConfiguration> => {
    // Cache for 4 minutes (TURN credentials typically expire in >= 5m)
    if (Date.now() - fetchedAtRef.current < 240_000) {
      return iceConfigRef.current;
    }
    try {
      const res = await api.get('/calls/ice-servers');
      const servers = res.data?.iceServers;
      if (Array.isArray(servers) && servers.length > 0) {
        iceConfigRef.current = { iceServers: servers };
        fetchedAtRef.current = Date.now();
      }
    } catch {
      // Fall back to default STUN servers silently
    }
    return iceConfigRef.current;
  }, []);

  useEffect(() => {
    refreshIceServers();
  }, [refreshIceServers]);

  return { iceConfigRef, refreshIceServers };
}
