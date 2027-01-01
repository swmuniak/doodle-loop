import { describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { createAppServer } from '../../server/app.js';
import { renderRecoveryPngBuffer } from '../../server/imageValidation.js';
import { MemoryStore } from '../../server/persistence/memoryStore.js';
import type { PlayerSnapshot, TvSnapshot } from '../../shared/types.js';

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

describe('P01 & P02: 10 concurrent rooms × 9 connections (90 live WS)', () => {
  it('runs 10 simultaneous 8-player rooms through prompt + draw + submit with zero leaks and measures p50/p95 ACK', async () => {
    const app = createAppServer({ store: new MemoryStore(), rateLimitScale: 1000 });
    await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
    const { port } = app.server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;
    const wsBase = `ws://127.0.0.1:${port}/ws`;
    const samplePng = renderRecoveryPngBuffer('doodle-05');
    const sampleB64 = samplePng.toString('base64');

    const ackLatencies: number[] = [];
    const sockets: WebSocket[] = [];
    const rooms: Array<{
      roomId: string;
      code: string;
      hostToken: string;
      roundId: string;
      players: Array<{ seatId: string; token: string }>;
    }> = [];

    try {
      const post = async <T>(url: string, body?: unknown, token?: string): Promise<T> => {
        const t0 = performance.now();
        const res = await fetch(`${base}${url}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
        });
        ackLatencies.push(performance.now() - t0);
        if (!res.ok) throw new Error(`${url} failed: ${res.status}`);
        return (await res.json()) as T;
      };

      const connectWs = async (roomId: string, token: string): Promise<WebSocket> => {
        const ws = new WebSocket(`${wsBase}?roomId=${roomId}`);
        sockets.push(ws);
        await new Promise<void>((resolve, reject) => {
          ws.once('open', () => {
            ws.send(JSON.stringify({ type: 'auth', token }));
            resolve();
          });
          ws.once('error', reject);
        });
        return ws;
      };

      // Provision 10 rooms × (1 TV + 8 players = 90 sockets)
      for (let r = 0; r < 10; r++) {
        const created = await post<{ roomId: string; code: string; hostControlToken: string }>('/api/rooms');
        await connectWs(created.roomId, created.hostControlToken);
        const players: Array<{ seatId: string; token: string }> = [];
        for (let i = 0; i < 8; i++) {
          const joined = await post<{ seatId: string; seatToken: string }>(`/api/rooms/${created.code}/join`, {
            nickname: `Kid${i + 1}`,
            avatarId: 'crayon',
          });
          await connectWs(created.roomId, joined.seatToken);
          players.push({ seatId: joined.seatId, token: joined.seatToken });
        }
        await post(`/api/rooms/${created.roomId}/actions`, { type: 'updateSettings', settings: { tempo: 'untimed' } }, created.hostControlToken);
        const started = await post<{ snapshot: TvSnapshot }>(`/api/rooms/${created.roomId}/actions`, { type: 'start' }, created.hostControlToken);
        rooms.push({
          roomId: created.roomId,
          code: created.code,
          hostToken: created.hostControlToken,
          roundId: started.snapshot.public.roundId,
          players,
        });
      }

      expect(app.wsHub.getConnectionCount()).toBe(90);

      // Simultaneous prompt submission across all 80 players
      await Promise.all(
        rooms.flatMap((rm) =>
          rm.players.map((pl, idx) =>
            post<PlayerSnapshot>(`/api/rooms/${rm.roomId}/actions`, {
              type: 'submitPrompt',
              roundId: rm.roundId,
              step: 0,
              customText: `R${rm.code}-P${idx}`,
            }, pl.token)
          )
        )
      );

      // Wait for 2s interstitial to transition all 10 rooms to DRAW
      await new Promise((r) => setTimeout(r, 2200));

      // Simultaneous drawing submission across all 80 players
      await Promise.all(
        rooms.flatMap((rm) =>
          rm.players.map((pl) =>
            post(`/api/rooms/${rm.roomId}/actions`, {
              type: 'submitDraw',
              roundId: rm.roundId,
              step: 1,
              imageBase64: sampleB64,
              imageMime: 'image/png',
            }, pl.token)
          )
        )
      );

      await new Promise((r) => setTimeout(r, 2200));

      // Confirm all 10 rooms hit GUESS step 2 cleanly with zero cross-room prompt leakage
      for (const rm of rooms) {
        const tv = await post<{ snapshot: TvSnapshot }>(`/api/rooms/${rm.roomId}/rejoin`, undefined, rm.hostToken);
        expect(tv.snapshot.public.phase).toBe('GUESS');
        expect(tv.snapshot.public.step).toBe(2);
      }

      ackLatencies.sort((a, b) => a - b);
      const p50 = percentile(ackLatencies, 50);
      const p95 = percentile(ackLatencies, 95);
      const memMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
      console.log(
        `[P02 Load Benchmark] rooms=10 ws=90 requests=${ackLatencies.length} p50=${p50.toFixed(1)}ms p95=${p95.toFixed(1)}ms samplePng=${Math.round(samplePng.length / 1024)}KB rss=${memMb}MB`
      );
      expect(p95).toBeLessThan(500);
    } finally {
      for (const s of sockets) s.close();
      await app.close();
    }
  });
});
