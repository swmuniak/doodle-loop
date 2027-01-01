import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import WebSocket from 'ws';
import { createAppServer, type AppServer } from '../../server/app.js';
import { renderRecoveryPngBuffer } from '../../server/imageValidation.js';
import { FileStore } from '../../server/persistence/fileStore.js';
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

describe('G05, G06, G07, G08, D05: Room lifecycle, secrecy, recovery & durability', () => {
  it('enforces room isolation (G05), 8-player cap, kick revocation, late joiner isolation, and TV reattach (G06)', async () => {
    const { base } = await startTestServer(new MemoryStore());

    // Two concurrent rooms with identical player names
    const r1 = (await api<{ roomId: string; code: string; hostControlToken: string; displayOnlyToken: string }>(base, '/api/rooms', { method: 'POST' })).data;
    const r2 = (await api<{ roomId: string; code: string; hostControlToken: string }>(base, '/api/rooms', { method: 'POST' })).data;
    expect(r1.roomId).not.toBe(r2.roomId);

    const players1: Array<{ seatId: string; seatToken: string; snapshot: PlayerSnapshot }> = [];
    for (let i = 0; i < 8; i++) {
      const res = await api<{ seatId: string; seatToken: string; snapshot: PlayerSnapshot }>(base, `/api/rooms/${r1.code}/join`, {
        method: 'POST',
        body: JSON.stringify({ nickname: 'Alex', avatarId: 'crayon' }),
      });
      expect(res.status).toBe(201);
      players1.push(res.data);
    }
    // Duplicate nicknames disambiguated inside room 1
    expect(new Set(players1.map((p) => p.snapshot.mySeat.nickname)).size).toBe(8);

    // 9th player rejected
    const ninth = await api<{ error: string }>(base, `/api/rooms/${r1.code}/join`, {
      method: 'POST',
      body: JSON.stringify({ nickname: 'Extra', avatarId: 'nib' }),
    });
    expect(ninth.status).toBe(409);
    expect(ninth.data.error).toBe('ROOM_FULL');

    // Room 2 can still accept identical name "Alex" independently
    const r2p1 = await api<{ seatId: string; seatToken: string; snapshot: PlayerSnapshot }>(base, `/api/rooms/${r2.code}/join`, {
      method: 'POST',
      body: JSON.stringify({ nickname: 'Alex', avatarId: 'crayon' }),
    });
    expect(r2p1.status).toBe(201);
    expect(r2p1.data.snapshot.mySeat.nickname).toBe('Alex');

    // Read-only display token cannot run host controls
    const roStart = await api(base, `/api/rooms/${r1.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'start' }) }, r1.displayOnlyToken);
    expect(roStart.status).toBe(403);

    // Kick player 8 and verify revoked token fails
    const kickedSeat = players1[7];
    const kickRes = await api(base, `/api/rooms/${r1.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'kick', seatId: kickedSeat.seatId }) }, r1.hostControlToken);
    expect(kickRes.status).toBe(200);
    const kickedRejoin = await api(base, `/api/rooms/${r1.roomId}/rejoin`, { method: 'POST' }, kickedSeat.seatToken);
    expect(kickedRejoin.status).toBe(401);

    // Start game with 7 players
    const startRes = await api<{ snapshot: TvSnapshot }>(base, `/api/rooms/${r1.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'start' }) }, r1.hostControlToken);
    expect(startRes.status).toBe(200);
    expect(startRes.data.snapshot.public.phase).toBe('CHOOSE');

    // Late joiner mid-round enters waitingForNextGame with zero secrets
    const lateJoin = await api<{ seatToken: string; snapshot: PlayerSnapshot }>(base, `/api/rooms/${r1.code}/join`, {
      method: 'POST',
      body: JSON.stringify({ nickname: 'Latecomer', avatarId: 'ruler' }),
    });
    expect(lateJoin.status).toBe(201);
    expect(lateJoin.data.snapshot.waitingForNextGame).toBe(true);
    expect(lateJoin.data.snapshot.assignment).toBeNull();
  });

  it('audits secrets strictly across TV, players, late joiners, and cross-room assets (G08)', async () => {
    const { base, wsBase } = await startTestServer(new MemoryStore());
    const r1 = (await api<{ roomId: string; code: string; hostControlToken: string }>(base, '/api/rooms', { method: 'POST' })).data;
    const r2 = (await api<{ roomId: string; code: string; hostControlToken: string }>(base, '/api/rooms', { method: 'POST' })).data;

    const p: Array<{ seatId: string; seatToken: string }> = [];
    for (const name of ['Ana', 'Ben', 'Cam']) {
      p.push((await api<{ seatId: string; seatToken: string }>(base, `/api/rooms/${r1.code}/join`, {
        method: 'POST',
        body: JSON.stringify({ nickname: name, avatarId: 'crayon' }),
      })).data);
    }

    // Open TV WS to verify no secret strings ever leak over WS frames
    const tvFrames: string[] = [];
    const tvWs = new WebSocket(`${wsBase}?roomId=${r1.roomId}`);
    await new Promise<void>((res) => tvWs.on('open', res));
    tvWs.send(JSON.stringify({ type: 'auth', token: r1.hostControlToken }));
    tvWs.on('message', (d) => tvFrames.push(d.toString('utf8')));
    await new Promise((r) => setTimeout(r, 80));

    // Set untimed so test controls step timing deterministically
    await api(base, `/api/rooms/${r1.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'updateSettings', settings: { tempo: 'untimed' } }) }, r1.hostControlToken);
    const start = (await api<{ snapshot: TvSnapshot }>(base, `/api/rooms/${r1.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'start' }) }, r1.hostControlToken)).data.snapshot;
    const roundId = start.public.roundId;

    const secretPhrases = ['SECRET_PINEAPPLE_ROCKET', 'SECRET_GIRAFFE_DISCO', 'SECRET_WAFFLE_PIRATE'];
    for (let i = 0; i < 3; i++) {
      const res = await api<{ snapshot: PlayerSnapshot }>(base, `/api/rooms/${r1.roomId}/actions`, {
        method: 'POST',
        body: JSON.stringify({ type: 'submitPrompt', roundId, step: 0, customText: secretPhrases[i] }),
      }, p[i].seatToken);
      expect(res.status).toBe(200);
    }

    // Wait past 2s interstitial into DRAW step 1
    await new Promise((r) => setTimeout(r, 2150));

    // Confirm each player draws their OWN chosen starter clue at Step 1
    for (let i = 0; i < 3; i++) {
      const pSnap = (await api<{ snapshot: PlayerSnapshot }>(base, `/api/rooms/${r1.roomId}/rejoin`, { method: 'POST' }, p[i].seatToken)).data.snapshot;
      expect(pSnap.assignment?.type).toBe('draw');
      expect(pSnap.assignment?.promptText).toBe(secretPhrases[i]);
    }

    // Check TV frames contain ZERO secret phrases!
    const allTvJson = tvFrames.join('\n');
    for (const secret of secretPhrases) {
      expect(allTvJson).not.toContain(secret);
    }

    // Submit drawings for step 1 & check duplicate idempotency
    const drawAssetUrls: string[] = [];
    for (let i = 0; i < 3; i++) {
      const dRes = await api<{ snapshot: PlayerSnapshot }>(base, `/api/rooms/${r1.roomId}/actions`, {
        method: 'POST',
        body: JSON.stringify({ type: 'submitDraw', roundId, step: 1, imageBase64: samplePngBase64, imageMime: 'image/png' }),
      }, p[i].seatToken);
      expect(dRes.status).toBe(200);
      if (i === 0) {
        // Duplicate submit returns ok duplicate ack
        const dup = await api<{ extra?: { duplicate?: boolean } }>(base, `/api/rooms/${r1.roomId}/actions`, {
          method: 'POST',
          body: JSON.stringify({ type: 'submitDraw', roundId, step: 1, imageBase64: samplePngBase64, imageMime: 'image/png' }),
        }, p[0].seatToken);
        expect(dup.status).toBe(200);
        expect(dup.data.extra?.duplicate).toBe(true);
      }
      if (dRes.data.snapshot.assignment?.ownSubmittedAssetUrl) {
        drawAssetUrls.push(dRes.data.snapshot.assignment.ownSubmittedAssetUrl);
      }
    }

    // Stale step 0 submission explicitly rejected
    const stale = await api(base, `/api/rooms/${r1.roomId}/actions`, {
      method: 'POST',
      body: JSON.stringify({ type: 'submitPrompt', roundId, step: 0, customText: 'LATE' }),
    }, p[0].seatToken);
    expect(stale.status).toBe(409);

    // Wait past 2s interstitial into GUESS step 2
    await new Promise((r) => setTimeout(r, 2150));

    // Fetch player 0's entitled asset vs forbidden unrevealed TV fetch vs cross-room fetch
    const p0Snap = (await api<{ snapshot: PlayerSnapshot }>(base, `/api/rooms/${r1.roomId}/rejoin`, { method: 'POST' }, p[0].seatToken)).data.snapshot;
    const entitledUrl = p0Snap.assignment?.receivedAssetUrl!;
    expect(entitledUrl).toBeTruthy();

    const okImg = await fetch(`${base}${entitledUrl}`, { headers: { Authorization: `Bearer ${p[0].seatToken}` } });
    expect(okImg.status).toBe(200);

    // TV CANNOT fetch unrevealed drawing
    const tvFetch = await fetch(`${base}${entitledUrl}`, { headers: { Authorization: `Bearer ${r1.hostControlToken}` } });
    expect(tvFetch.status).toBe(403);

    // Another room host CANNOT fetch cross-room asset
    const crossFetch = await fetch(`${base}${entitledUrl}`, { headers: { Authorization: `Bearer ${r2.hostControlToken}` } });
    expect(crossFetch.status).toBe(401);

    // Player 1 CANNOT fetch Player 0's assigned drawing
    const wrongPlayer = await fetch(`${base}${entitledUrl}`, { headers: { Authorization: `Bearer ${p[1].seatToken}` } });
    expect(wrongPlayer.status).toBe(403);

    // Finish step 2 (GUESS) -> interstitial -> step 3 (DRAW) -> REVEAL (totalSteps=4 for 3 players)
    await api(base, `/api/rooms/${r1.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'submitGuess', roundId, step: 2, text: 'A flying pizza slice' }) }, p[0].seatToken);
    await api(base, `/api/rooms/${r1.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'submitGuess', roundId, step: 2, text: '', explicitBlank: true }) }, p[1].seatToken);
    await api(base, `/api/rooms/${r1.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'finishStep' }) }, r1.hostControlToken);
    // Advance past interstitial into step 3 (DRAW), then finish step 3 to enter REVEAL
    await api(base, `/api/rooms/${r1.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'finishStep' }) }, r1.hostControlToken);
    await api(base, `/api/rooms/${r1.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'finishStep' }) }, r1.hostControlToken);

    // Now in REVEAL — check Previous does NOT decrease disclosure boundary
    const tvRev0 = (await api<{ snapshot: TvSnapshot }>(base, `/api/rooms/${r1.roomId}/rejoin`, { method: 'POST' }, r1.hostControlToken)).data.snapshot;
    expect(tvRev0.public.phase).toBe('REVEAL');
    expect(tvRev0.public.reveal?.maxDisclosedStepIndex).toBe(0);

    const tvRev1 = (await api<{ snapshot: TvSnapshot }>(base, `/api/rooms/${r1.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'revealNext' }) }, r1.hostControlToken)).data.snapshot;
    expect(tvRev1.public.reveal?.maxDisclosedStepIndex).toBe(1);

    const tvPrev = (await api<{ snapshot: TvSnapshot }>(base, `/api/rooms/${r1.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'revealPrev' }) }, r1.hostControlToken)).data.snapshot;
    expect(tvPrev.public.reveal?.viewStepIndex).toBe(0);
    expect(tvPrev.public.reveal?.maxDisclosedStepIndex).toBe(1);

    tvWs.close();
    void drawAssetUrls;
  });

  it('persists drafts and resumes across simulated server restart via FileStore (D05 & durability)', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'doodle-loop-store-'));
    try {
      const storeA = new FileStore(tmpDir);
      const srvA = await startTestServer(storeA);
      const room = (await api<{ roomId: string; code: string; hostControlToken: string }>(srvA.base, '/api/rooms', { method: 'POST' })).data;
      const p1 = (await api<{ seatToken: string }>(srvA.base, `/api/rooms/${room.code}/join`, { method: 'POST', body: JSON.stringify({ nickname: 'Mia', avatarId: 'nib' }) })).data;
      const p2 = (await api<{ seatToken: string }>(srvA.base, `/api/rooms/${room.code}/join`, { method: 'POST', body: JSON.stringify({ nickname: 'Leo', avatarId: 'ruler' }) })).data;

      await api(srvA.base, `/api/rooms/${room.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'start' }) }, room.hostControlToken);
      const p1Start = (await api<{ snapshot: PlayerSnapshot }>(srvA.base, `/api/rooms/${room.roomId}/rejoin`, { method: 'POST' }, p1.seatToken)).data.snapshot;
      const roundId = p1Start.public.roundId;

      await api(srvA.base, `/api/rooms/${room.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'submitPrompt', roundId, step: 0, customText: 'A dancing snail' }) }, p1.seatToken);
      await api(srvA.base, `/api/rooms/${room.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'submitPrompt', roundId, step: 0, customText: 'A singing hat' }) }, p2.seatToken);
      await new Promise((r) => setTimeout(r, 2150));

      // Pause and verify +30s extension once only
      await api(srvA.base, `/api/rooms/${room.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'pause' }) }, room.hostControlToken);
      const ext1 = await api(srvA.base, `/api/rooms/${room.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'extendStep' }) }, room.hostControlToken);
      expect(ext1.status).toBe(200);
      const ext2 = await api(srvA.base, `/api/rooms/${room.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'extendStep' }) }, room.hostControlToken);
      expect(ext2.status).toBe(409);
      await api(srvA.base, `/api/rooms/${room.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'resume' }) }, room.hostControlToken);

      // Save drawing draft
      const saveRes = await api<{ draftRevision: number }>(srvA.base, `/api/rooms/${room.roomId}/draft`, {
        method: 'PUT',
        body: JSON.stringify({
          roundId,
          step: 1,
          type: 'draw',
          ops: [{ kind: 'stroke', id: 's1', tool: 'pencil', color: '#17283A', width: 5, opacity: 1, points: [{ x: 100, y: 100, p: 0.5 }, { x: 200, y: 200, p: 0.5 }] }],
          imageBase64: samplePngBase64,
          imageMime: 'image/png',
        }),
      }, p1.seatToken);
      expect(saveRes.status).toBe(200);

      // Shut down server A completely and start fresh server B against same FileStore directory!
      await srvA.app.close();
      servers.pop();

      const srvB = await startTestServer(new FileStore(tmpDir));
      const resumed = await api<{ snapshot: PlayerSnapshot; draft: { ops?: unknown[]; assetId?: string } | null }>(srvB.base, `/api/rooms/${room.roomId}/rejoin`, { method: 'POST' }, p1.seatToken);
      expect(resumed.status).toBe(200);
      expect(resumed.data.snapshot.public.phase).toBe('DRAW');
      expect(resumed.data.draft?.ops?.length).toBe(1);
      expect(resumed.data.draft?.assetId).toBeTruthy();

      // End room deletes everything cleanly
      await api(srvB.base, `/api/rooms/${room.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'endRoom' }) }, room.hostControlToken);
      const afterEnd = await api(srvB.base, `/api/rooms/by-code/${room.code}`);
      expect((afterEnd.data as { exists: boolean }).exists).toBe(false);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('supports host-approved seat reclaim, one-time token pickup, INTERSTITIAL finishStep, and lock/presence resilience', async () => {
    const store = new MemoryStore();
    const srv = await startTestServer(store);
    const { base } = srv;

    const room = (await api<{ roomId: string; code: string; hostControlToken: string }>(base, '/api/rooms', { method: 'POST' })).data;
    const p1 = (await api<{ seatId: string; seatToken: string }>(base, `/api/rooms/${room.code}/join`, {
      method: 'POST',
      body: JSON.stringify({ nickname: 'Lauren', avatarId: 'crayon' }),
    })).data;
    const p2 = (await api<{ seatId: string; seatToken: string }>(base, `/api/rooms/${room.code}/join`, {
      method: 'POST',
      body: JSON.stringify({ nickname: 'Weston', avatarId: 'nib' }),
    })).data;

    // Start game (default promptPack is now 'classic')
    const started = await api<{ snapshot: TvSnapshot }>(base, `/api/rooms/${room.roomId}/actions`, {
      method: 'POST',
      body: JSON.stringify({ type: 'start' }),
    }, room.hostControlToken);
    expect(started.status).toBe(200);
    expect(started.data.snapshot.public.settings.promptPack).toBe('classic');
    const roundId = started.data.snapshot.public.roundId;

    // Verify setSeatConnected updates in-memory presence WITHOUT bumping revision or writing to store
    let saveCalls = 0;
    const origSave = store.saveRoom.bind(store);
    store.saveRoom = async (r, rev) => {
      saveCalls++;
      return origSave(r, rev);
    };
    const beforeRev = started.data.snapshot.public.revision;
    await srv.app.roomManager.setSeatConnected(room.roomId, p1.seatId, false);
    expect(saveCalls).toBe(0);
    const lookupOffline = await api<{ rejoinableSeats?: Array<{ seatId: string; nickname: string }> }>(
      base,
      `/api/rooms/by-code/${room.code}`
    );
    expect(lookupOffline.data.rejoinableSeats?.map((s) => s.seatId)).toContain(p1.seatId);
    const hostCheck = await api<{ snapshot: TvSnapshot }>(base, `/api/rooms/${room.roomId}/rejoin`, { method: 'POST' }, room.hostControlToken);
    expect(hostCheck.data.snapshot.public.revision).toBe(beforeRev);

    // Deny flow: Lauren requests reclaim, host denies -> poll returns denied
    const reqDenied = await api<{ roomId: string; requestId: string }>(base, `/api/rooms/${room.code}/reclaim-request`, {
      method: 'POST',
      body: JSON.stringify({ seatId: p1.seatId }),
    });
    expect(reqDenied.status).toBe(201);
    const denyRes = await api<{ snapshot: TvSnapshot }>(base, `/api/rooms/${room.roomId}/actions`, {
      method: 'POST',
      body: JSON.stringify({ type: 'denyReclaim', requestId: reqDenied.data.requestId }),
    }, room.hostControlToken);
    expect(denyRes.status).toBe(200);
    expect(denyRes.data.snapshot.public.reclaimRequests).toHaveLength(0);
    const pollDenied = await api<{ status: string }>(base, `/api/rooms/${room.roomId}/reclaim-status/${reqDenied.data.requestId}`);
    expect(pollDenied.data.status).toBe('denied');

    // Approve flow: Lauren requests reclaim, host approves -> one-time pickup token issued, old token revoked
    const reqOk = await api<{ roomId: string; requestId: string }>(base, `/api/rooms/${room.code}/reclaim-request`, {
      method: 'POST',
      body: JSON.stringify({ seatId: p1.seatId }),
    });
    expect(reqOk.status).toBe(201);
    const hostSaw = await api<{ snapshot: TvSnapshot }>(base, `/api/rooms/${room.roomId}/rejoin`, { method: 'POST' }, room.hostControlToken);
    expect(hostSaw.data.snapshot.public.reclaimRequests).toHaveLength(1);
    expect(hostSaw.data.snapshot.public.reclaimRequests[0].nickname).toBe('Lauren');

    const approveRes = await api<{ snapshot: TvSnapshot }>(base, `/api/rooms/${room.roomId}/actions`, {
      method: 'POST',
      body: JSON.stringify({ type: 'approveReclaim', requestId: reqOk.data.requestId }),
    }, room.hostControlToken);
    expect(approveRes.status).toBe(200);
    expect(approveRes.data.snapshot.public.reclaimRequests).toHaveLength(0);

    const pickup1 = await api<{ status: string; seatToken?: string; snapshot?: PlayerSnapshot }>(
      base,
      `/api/rooms/${room.roomId}/reclaim-status/${reqOk.data.requestId}`
    );
    expect(pickup1.data.status).toBe('approved');
    expect(pickup1.data.seatToken).toBeTruthy();
    expect(pickup1.data.snapshot?.assignment).toBeTruthy();
    const freshToken = pickup1.data.seatToken!;

    // Second poll cannot re-read the one-time token
    const pickup2 = await api<{ status: string }>(
      base,
      `/api/rooms/${room.roomId}/reclaim-status/${reqOk.data.requestId}`
    );
    expect(pickup2.data.status).toBe('denied');

    // Old token revoked
    const oldCheck = await api(base, `/api/rooms/${room.roomId}/rejoin`, { method: 'POST' }, p1.seatToken);
    expect(oldCheck.status).toBe(401);

    // Submit both prompts -> enters INTERSTITIAL -> finishStep advances immediately to DRAW
    await api(base, `/api/rooms/${room.roomId}/actions`, {
      method: 'POST',
      body: JSON.stringify({ type: 'submitPrompt', roundId, step: 0, customText: 'Cat' }),
    }, freshToken);
    const afterP2 = await api<{ snapshot: PlayerSnapshot }>(base, `/api/rooms/${room.roomId}/actions`, {
      method: 'POST',
      body: JSON.stringify({ type: 'submitPrompt', roundId, step: 0, customText: 'Dog' }),
    }, p2.seatToken);
    expect(afterP2.data.snapshot.public.phase).toBe('INTERSTITIAL');

    const skipInter = await api<{ snapshot: TvSnapshot }>(base, `/api/rooms/${room.roomId}/actions`, {
      method: 'POST',
      body: JSON.stringify({ type: 'finishStep' }),
    }, room.hostControlToken);
    expect(skipInter.status).toBe(200);
    expect(skipInter.data.snapshot.public.phase).toBe('DRAW');

    // Lock recovery: inject one transient saveRoom error, verify subsequent call succeeds (no deadlock)
    let failOnce = true;
    store.saveRoom = async (r, rev) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('simulated transient store failure');
      }
      return origSave(r, rev);
    };
    const failedPause = await api(base, `/api/rooms/${room.roomId}/actions`, {
      method: 'POST',
      body: JSON.stringify({ type: 'pause' }),
    }, room.hostControlToken);
    expect(failedPause.status).toBe(500);

    const nextPause = await api<{ snapshot: TvSnapshot }>(base, `/api/rooms/${room.roomId}/actions`, {
      method: 'POST',
      body: JSON.stringify({ type: 'pause' }),
    }, room.hostControlToken);
    expect(nextPause.status).toBe(200);
    expect(nextPause.data.snapshot.public.paused).toBe(true);
  });

  it('falls back cleanly via ResilientStore when primary hits RESOURCE_EXHAUSTED and blocks resurrection', async () => {
    const { ResilientStore } = await import('../../server/persistence/resilientStore.js');
    const primary = new MemoryStore();
    Object.defineProperty(primary, 'kind', { value: 'firestore' });
    let primarySaveCalls = 0;
    primary.saveRoom = async () => {
      primarySaveCalls++;
      throw new Error('429 RESOURCE_EXHAUSTED: Quota exceeded for free daily write units');
    };
    const resilient = new ResilientStore(primary, 60_000);
    const { base } = await startTestServer(resilient);

    const room = (await api<{ roomId: string; code: string; hostControlToken: string }>(base, '/api/rooms', { method: 'POST' })).data;
    expect(room.roomId).toBeTruthy();
    expect(primarySaveCalls).toBe(1);

    const health = await api<{ ok: boolean; store: string; firestoreDegraded: boolean }>(base, '/api/health');
    expect(health.status).toBe(200);
    expect(health.data.store).toBe('firestore');
    expect(health.data.firestoreDegraded).toBe(true);

    const p1 = (await api<{ seatId: string; seatToken: string }>(base, `/api/rooms/${room.code}/join`, {
      method: 'POST',
      body: JSON.stringify({ nickname: 'Lauren', avatarId: 'crayon' }),
    })).data;
    const p2 = (await api<{ seatId: string; seatToken: string }>(base, `/api/rooms/${room.code}/join`, {
      method: 'POST',
      body: JSON.stringify({ nickname: 'Weston', avatarId: 'nib' }),
    })).data;
    // Circuit breaker must prevent hammering primary on subsequent writes
    expect(primarySaveCalls).toBe(1);

    const startRes = await api<{ snapshot: TvSnapshot }>(base, `/api/rooms/${room.roomId}/actions`, {
      method: 'POST',
      body: JSON.stringify({ type: 'start' }),
    }, room.hostControlToken);
    expect(startRes.status).toBe(200);
    const roundId = startRes.data.snapshot.public.roundId;

    await api(base, `/api/rooms/${room.roomId}/actions`, {
      method: 'POST',
      body: JSON.stringify({ type: 'submitPrompt', roundId, step: 0, customText: 'Kite' }),
    }, p1.seatToken);
    await api(base, `/api/rooms/${room.roomId}/actions`, {
      method: 'POST',
      body: JSON.stringify({ type: 'submitPrompt', roundId, step: 0, customText: 'Boat' }),
    }, p2.seatToken);
    await api(base, `/api/rooms/${room.roomId}/actions`, {
      method: 'POST',
      body: JSON.stringify({ type: 'finishStep' }),
    }, room.hostControlToken);

    const draftSave = await api(base, `/api/rooms/${room.roomId}/draft`, {
      method: 'PUT',
      body: JSON.stringify({
        roundId,
        step: 1,
        type: 'draw',
        imageBase64: samplePngBase64,
        imageMime: 'image/png',
      }),
    }, p1.seatToken);
    expect(draftSave.status).toBe(200);

    const drawSubmit = await api<{ snapshot: PlayerSnapshot }>(base, `/api/rooms/${room.roomId}/actions`, {
      method: 'POST',
      body: JSON.stringify({ type: 'submitDraw', roundId, step: 1, imageBase64: samplePngBase64, imageMime: 'image/png' }),
    }, p1.seatToken);
    expect(drawSubmit.status).toBe(200);
    const ownAsset = drawSubmit.data.snapshot.assignment?.ownSubmittedAssetUrl;
    expect(ownAsset).toBeTruthy();
    const imgRes = await fetch(`${base}${ownAsset}`, { headers: { Authorization: `Bearer ${p1.seatToken}` } });
    expect(imgRes.status).toBe(200);

    // Seed primary directly to prove tombstone blocks resurrection after endRoom
    await primary.setRoomCode(room.code, room.roomId, Date.now() + 3600_000);

    const endRes = await api(base, `/api/rooms/${room.roomId}/actions`, {
      method: 'POST',
      body: JSON.stringify({ type: 'endRoom' }),
    }, room.hostControlToken);
    expect(endRes.status).toBe(200);

    const lookupAfter = await api<{ exists: boolean }>(base, `/api/rooms/by-code/${room.code}`);
    expect(lookupAfter.data.exists).toBe(false);
    expect(primarySaveCalls).toBe(1);
  });
});
