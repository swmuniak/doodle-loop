import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createAppServer, type AppServer } from '../../server/app.js';
import { renderRecoveryPngBuffer } from '../../server/imageValidation.js';
import { MemoryStore } from '../../server/persistence/memoryStore.js';
import type { PersistenceStore } from '../../server/persistence/store.js';
import type { PlayerSnapshot, TvSnapshot } from '../../shared/types.js';

const servers: AppServer[] = [];
afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()!.close();
  }
});

async function startTestServer(store: PersistenceStore) {
  const app = createAppServer({ store, rateLimitScale: 100 });
  servers.push(app);
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  const { port } = app.server.address() as AddressInfo;
  return { app, base: `http://127.0.0.1:${port}`, wsBase: `ws://127.0.0.1:${port}/ws` };
}

async function api<T>(base: string, urlPath: string, init: RequestInit = {}, token?: string): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(init.headers as Record<string, string>) };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${urlPath}`, { ...init, headers });
  const data = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, data };
}

const samplePngBase64 = renderRecoveryPngBuffer('doodle-03').toString('base64');


it('accepts the final complete drawing after the visible deadline, rejects it after the fixed grace, and hands off exact final bytes', async () => {
  const store = new MemoryStore();
  const { base } = await startTestServer(store);
  const r = (await api<{roomId: string; code: string; hostControlToken: string}>(base, '/api/rooms', {method: 'POST'})).data;
  const players: Array<{ seatId: string; seatToken: string }> = [];
  for (const nickname of ['One', 'Two', 'Three']) {
    players.push((await api<{seatId: string; seatToken: string}>(base, `/api/rooms/${r.code}/join`, {
      method: 'POST', body: JSON.stringify({nickname, avatarId: 'crayon'}),
    })).data);
  }
  const action = (token: string, body: Record<string, unknown>) => api<{snapshot: PlayerSnapshot | TvSnapshot}>(
    base, `/api/rooms/${r.roomId}/actions`, {method: 'POST', body: JSON.stringify(body)}, token);
  const start = await action(r.hostControlToken, {type: 'start'});
  const roundId = start.data.snapshot.public.roundId;
  for (const p of players) expect((await action(p.seatToken, {type: 'submitPrompt', roundId, step: 0, customText: 'Cake'})).status).toBe(200);
  const advance = await action(r.hostControlToken, {type: 'finishStep'});
  const deadline = advance.data.snapshot.public.deadlineAt!;
  expect(advance.data.snapshot.public.phase).toBe('DRAW');
  const partial = renderRecoveryPngBuffer('doodle-04');
  const final = Buffer.from(samplePngBase64, 'base64');
  expect(partial.equals(final)).toBe(false);
  expect((await api(base, `/api/rooms/${r.roomId}/draft`, {
    method: 'PUT', body: JSON.stringify({type: 'draw', roundId, step: 1, imageBase64: partial.toString('base64'), imageMime: 'image/png'}),
  }, players[0].seatToken)).status).toBe(200);
  const time = vi.spyOn(Date, 'now').mockReturnValue(deadline + 500);
  try {
    const done = await action(players[0].seatToken, {
      type: 'submitDraw', roundId, step: 1, imageBase64: samplePngBase64, imageMime: 'image/png',
    });
    expect(done.status).toBe(200);
    const room = await store.getRoom(r.roomId);
    const entry = room?.chains.flatMap(c => c.entries).find(e => e.step === 1 && e.authorSeatId === players[0].seatId);
    expect(entry?.assetId).toBeTruthy();
    const asset = await store.getAsset(r.roomId, entry!.assetId!);
    expect(asset?.bytes.equals(final)).toBe(true);
    time.mockReturnValue(deadline + 3500);
    const late = await action(players[1].seatToken, {
      type: 'submitDraw', roundId, step: 1, imageBase64: samplePngBase64, imageMime: 'image/png',
    });
    expect(late.status).toBe(409);
  } finally { time.mockRestore(); }
});
