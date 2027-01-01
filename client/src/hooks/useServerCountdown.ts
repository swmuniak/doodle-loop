import { useEffect, useState } from 'react';

export function useServerCountdown(
  deadlineAt: number | null,
  paused: boolean,
  pausedRemainingMs: number | null,
  serverOffsetMs: number
): { remainingSec: number | null; urgent: boolean } {
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (paused || deadlineAt === null) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [deadlineAt, paused]);

  if (paused && pausedRemainingMs !== null) {
    const sec = Math.max(0, Math.ceil(pausedRemainingMs / 1000));
    return { remainingSec: sec, urgent: sec <= 10 };
  }
  if (deadlineAt === null) {
    return { remainingSec: null, urgent: false };
  }
  const serverNow = now + serverOffsetMs;
  const remainingMs = Math.max(0, deadlineAt - serverNow);
  const sec = Math.ceil(remainingMs / 1000);
  return { remainingSec: sec, urgent: sec <= 10 };
}

export function formatSeconds(sec: number | null): string {
  if (sec === null) return '∞';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}s`;
}
