import { useEffect } from 'react';

import { useAuthContext } from 'src/auth/hooks';
import { CONFIG } from 'src/config-global';

export function RealtimeUpdates() {
  const { user } = useAuthContext();
  const accessToken = user?.accessToken;

  useEffect(() => {
    if (!accessToken) return undefined;

    let socket;
    let reconnectTimer;
    let retryDelay = 1000;
    let stopped = false;

    const connect = () => {
      if (stopped) return;
      const socketUrl = new URL('/ws/updates/', CONFIG.serverUrl || window.location.origin);
      socketUrl.protocol = socketUrl.protocol === 'https:' ? 'wss:' : 'ws:';
      socketUrl.searchParams.set('token', accessToken);
      socket = new WebSocket(socketUrl);

      socket.onopen = () => {
        retryDelay = 1000;
      };
      socket.onmessage = (message) => {
        try {
          const update = JSON.parse(message.data);
          if (update.type === 'system_update') {
            window.dispatchEvent(new CustomEvent('system:update', { detail: update }));
          }
        } catch {
          // Ignore malformed messages and keep the live connection open.
        }
      };
      socket.onclose = () => {
        if (!stopped) {
          reconnectTimer = window.setTimeout(connect, retryDelay);
          retryDelay = Math.min(retryDelay * 2, 30000);
        }
      };
      socket.onerror = () => socket.close();
    };

    connect();
    return () => {
      stopped = true;
      window.clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [accessToken]);

  return null;
}
