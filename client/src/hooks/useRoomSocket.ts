import { useEffect, useRef, useState } from 'react';
import type { PlayerSnapshot, TvSnapshot } from '@shared/types';
import { rejoinRoom } from '../api';

export interface RoomConnectionState<T extends TvSnapshot | PlayerSnapshot> {
  snapshot: T | null;
  connected: boolean;
  reconnecting: boolean;
  kicked: boolean;
  closed: boolean;
  error: string | null;
  serverOffsetMs: number;
  setSnapshot: (snap: T) => void;
}

export function useRoomSocket<T extends TvSnapshot | PlayerSnapshot>(
  roomId: string | null,
  token: string | null,
  initialSnapshot: T | null = null
): RoomConnectionState<T> {
  const [snapshot, setSnapshotState] = useState<T | null>(initialSnapshot);
  const [connected, setConnected] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [kicked, setKicked] = useState(false);
  const [closed, setClosed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const retryRef = useRef(0);

  const setSnapshot = (snap: T) => {
    setSnapshotState((prev) => {
      if (prev && snap.public.roundId === prev.public.roundId && snap.public.revision < prev.public.revision) {
        return prev;
      }
      return snap;
    });
    if (snap.public.serverNow) {
      setServerOffsetMs(snap.public.serverNow - Date.now());
    }
  };

  useEffect(() => {
    if (!roomId || !token) return;
    let alive = true;
    let ws: WebSocket | null = null;
    let timer: number | null = null;

    let pingTimer: number | null = null;

    const clearPing = () => {
      if (pingTimer !== null) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
    };

    const connect = () => {
      if (!alive) return;
      clearPing();
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws?roomId=${encodeURIComponent(roomId)}`;
      ws = new WebSocket(url);

      ws.onopen = () => {
        if (!alive) return;
        ws?.send(JSON.stringify({ type: 'auth', token }));
        setConnected(true);
        setReconnecting(false);
        setError(null);
        retryRef.current = 0;
        clearPing();
        pingTimer = window.setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25_000);
      };

      ws.onmessage = (ev) => {
        if (!alive) return;
        try {
          const msg = JSON.parse(String(ev.data)) as { type: string; snapshot?: T };
          if (msg.type === 'snapshot' && msg.snapshot) {
            setSnapshot(msg.snapshot);
          } else if (msg.type === 'closed') {
            setClosed(true);
            setConnected(false);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = (ev) => {
        if (!alive) return;
        clearPing();
        setConnected(false);
        if (ev.code === 4003) {
          setKicked(true);
          setReconnecting(false);
          return;
        }
        if (ev.code === 4004) {
          setClosed(true);
          setReconnecting(false);
          return;
        }
        setReconnecting(true);
        const delay = Math.min(5000, 400 * Math.pow(1.6, retryRef.current++));
        timer = window.setTimeout(async () => {
          if (!alive) return;
          try {
            const res = await rejoinRoom(roomId, token);
            if (alive) setSnapshot(res.snapshot as T);
          } catch (e) {
            const status = (e as { status?: number })?.status;
            if (status === 401 || status === 403) {
              setKicked(true);
              setReconnecting(false);
              return;
            }
            if (status === 404) {
              setClosed(true);
              setReconnecting(false);
              return;
            }
          }
          connect();
        }, delay);
      };

      ws.onerror = () => {
        if (!alive) return;
        setError('Connection hiccup — retrying...');
      };
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && alive) {
        void rejoinRoom(roomId, token)
          .then((res) => {
            if (alive) setSnapshot(res.snapshot as T);
          })
          .catch(() => {});
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    connect();

    return () => {
      alive = false;
      clearPing();
      document.removeEventListener('visibilitychange', handleVisibility);
      if (timer !== null) clearTimeout(timer);
      ws?.close();
    };
  }, [roomId, token]);

  return {
    snapshot,
    connected,
    reconnecting,
    kicked,
    closed,
    error,
    serverOffsetMs,
    setSnapshot,
  };
}
