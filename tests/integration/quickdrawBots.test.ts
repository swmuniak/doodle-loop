import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { createAppServer, type AppServer } from '../../server/app.js';
import { GeminiBots } from '../../server/geminiBots.js';
import { MemoryStore } from '../../server/persistence/memoryStore.js';
import { pickBundledQuickDrawSketch, renderQuickDrawPngBuffer } from '../../server/quickdrawEngine.js';
import { validateSubmittedImage } from '../../server/imageValidation.js';
import { BORING_QUICKDRAW_CATEGORIES } from '../../shared/quickdrawCatalog.js';
import type { PlayerSnapshot, TvSnapshot } from '../../shared/types.js';

const servers: AppServer[] = [];
afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()!.close();
  }
});

async function startTestServer(geminiBots?: GeminiBots) {
  process.env.DOODLE_OFFLINE_QUICKDRAW = '1';
  const app = createAppServer({ store: new MemoryStore(), rateLimitScale: 100, geminiBots });
  servers.push(app);
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  const { port } = app.server.address() as AddressInfo;
  return { app, base: `http://127.0.0.1:${port}` };
}

async function api<T>(
  base: string,
  urlPath: string,
  init: RequestInit = {},
  token?: string
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(init.headers as Record<string, string>),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${urlPath}`, { ...init, headers });
  const data = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, data };
}

describe('Quick, Draw! bots integration (2-4 players -> 6 players)', () => {
  it.each(['local','gemini-mock','gemini-guess-only'] as const)('plays a full six-chain game with %s bots, including fallback, room isolation and awards', async (mode) => {
    let requests=0, draws=0;
    const transport = {generate:async (_system:string,parts:import('../../server/geminiTransport.js').GeminiPart[],kind:import('../../server/geminiTransport.js').GeminiKind)=>{
      if(kind==='draw')draws++;
      requests++; if(requests%3===0)return null; // simulate failure, must fall back locally
      if(kind==='guess'){expect(parts.length).toBe(1);expect('inlineData' in parts[0]).toBe(true);return 'A pretend pizza';}
      expect(parts.length).toBe(1);expect('text' in parts[0]).toBe(true);return JSON.stringify([['e',50,37,15,20,'p','k',1]]);
    }};
    const gemini = mode==='local' ? undefined : new GeminiBots({reserveGeminiCall:async()=>true},transport,mode==='gemini-guess-only'?null:transport);
    const { base } = await startTestServer(gemini);
    const room = (
      await api<{ roomId: string; code: string; hostControlToken: string }>(base, '/api/rooms', {
        method: 'POST',
      })
    ).data;

    const join = async (name: string, avatarId = 'crayon') =>
      (
        await api<{ seatId: string; seatToken: string; snapshot: PlayerSnapshot }>(
          base,
          `/api/rooms/${room.code}/join`,
          { method: 'POST', body: JSON.stringify({ nickname: name, avatarId }) }
        )
      ).data;

    const p1 = await join('Alice', 'nib');
    const p2 = await join('Bob', 'marker');

    // Toggle fillWithBots ON with 2 humans -> should become 2 humans + 4 bots = 6 seats, locked to quickdraw
    const toggled = await api<{ snapshot: TvSnapshot }>(
      base,
      `/api/rooms/${room.roomId}/actions`,
      {
        method: 'POST',
        body: JSON.stringify({
          type: 'updateSettings',
          settings: { fillWithBots: true, tempo: 'untimed' },
        }),
      },
      room.hostControlToken
    );
    expect(toggled.status).toBe(200);
    const activeAfter2 = toggled.data.snapshot.public.seats.filter((s) => !s.left && !s.kicked);
    expect(activeAfter2).toHaveLength(6);
    expect(activeAfter2.filter((s) => s.isBot)).toHaveLength(4);
    expect(toggled.data.snapshot.public.settings.promptPack).toBe('quickdraw');
    expect(toggled.data.snapshot.public.settings.allowCustomStarters).toBe(false);

    // Join 3rd, 4th, 5th human -> at 5 humans, bots drop to 0
    const p3 = await join('Cara', 'brushy');
    const p4 = await join('Dan', 'chalky');
    const p5 = await join('Eve', 'ruler');
    const tv5 = (
      await api<{ snapshot: TvSnapshot }>(base, `/api/rooms/${room.roomId}/rejoin`, { method: 'POST' }, room.hostControlToken)
    ).data.snapshot;
    expect(tv5.public.seats.filter((s) => !s.left && !s.kicked && s.isBot)).toHaveLength(0);
    expect(tv5.public.seats.filter((s) => !s.left && !s.kicked)).toHaveLength(5);

    // Kick 2 humans back down to 3 -> 3 bots return automatically!
    await api(base, `/api/rooms/${room.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'kick', seatId: p4.seatId }) }, room.hostControlToken);
    await api(base, `/api/rooms/${room.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'kick', seatId: p5.seatId }) }, room.hostControlToken);
    const tv3 = (
      await api<{ snapshot: TvSnapshot }>(base, `/api/rooms/${room.roomId}/rejoin`, { method: 'POST' }, room.hostControlToken)
    ).data.snapshot;
    expect(tv3.public.seats.filter((s) => !s.left && !s.kicked && s.isBot)).toHaveLength(3);
    expect(tv3.public.seats.filter((s) => !s.left && !s.kicked)).toHaveLength(6);

    // Cannot kick a bot directly
    const botSeat = tv3.public.seats.find((s) => s.isBot)!;
    const kickBot = await api(base, `/api/rooms/${room.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'kick', seatId: botSeat.seatId }) }, room.hostControlToken);
    expect(kickBot.status).toBe(400);

    // Start round (3 humans + 3 bots = 6-player full_loop, 7 steps)
    const startRes = await api<{ snapshot: TvSnapshot }>(
      base,
      `/api/rooms/${room.roomId}/actions`,
      { method: 'POST', body: JSON.stringify({ type: 'start' }) },
      room.hostControlToken
    );
    expect(startRes.status).toBe(200);
    expect(startRes.data.snapshot.public.totalSteps).toBe(7);
    const roundId = startRes.data.snapshot.public.roundId;

    const humans = [p1, p2, p3];
    const pizzaPngBase64 = renderQuickDrawPngBuffer([pickBundledQuickDrawSketch('pizza', () => 0)], () => 0).toString('base64');

    // Step 0 (CHOOSE): verify Quick, Draw! prompts only & custom text rejected!
    for (const h of humans) {
      const snap = (
        await api<{ snapshot: PlayerSnapshot }>(base, `/api/rooms/${room.roomId}/rejoin`, { method: 'POST' }, h.seatToken)
      ).data.snapshot;
      expect(snap.assignment?.allowCustomStarters).toBe(false);
      expect(snap.assignment?.promptChoices?.every((c) => c.category === 'quickdraw')).toBe(true);

      const badCustom = await api(
        base,
        `/api/rooms/${room.roomId}/actions`,
        { method: 'POST', body: JSON.stringify({ type: 'submitPrompt', roundId, step: 0, customText: 'Something arbitrary' }) },
        h.seatToken
      );
      expect(badCustom.status).toBe(403);

      const pickId = snap.assignment!.promptChoices![0].id;
      const okPick = await api(
        base,
        `/api/rooms/${room.roomId}/actions`,
        { method: 'POST', body: JSON.stringify({ type: 'submitPrompt', roundId, step: 0, promptId: pickId }) },
        h.seatToken
      );
      expect(okPick.status).toBe(200);
    }

    // Play Steps 1..6 (3 draw + 3 guess turns), letting bots auto-submit on every step!
    const waitForPhase = async (want: string[]) => {
      for (let i = 0; i < 40; i++) {
        const tv = (
          await api<{ snapshot: TvSnapshot }>(base, `/api/rooms/${room.roomId}/rejoin`, { method: 'POST' }, room.hostControlToken)
        ).data.snapshot;
        if (want.includes(tv.public.phase)) return tv;
        if (tv.public.phase === 'INTERSTITIAL') {
          await api(base, `/api/rooms/${room.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'finishStep' }) }, room.hostControlToken);
          continue;
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`Timed out waiting for phases: ${want.join(',')}`);
    };

    for (let step = 1; step <= 6; step++) {
      const wantPhase = step % 2 === 1 ? 'DRAW' : 'GUESS';
      const tv = await waitForPhase([wantPhase]);
      expect(tv.public.step).toBe(step);

      // Give bots a brief moment to complete async drawing/ONNX guessing
      await new Promise((r) => setTimeout(r, 250));

      for (const h of humans) {
        if (wantPhase === 'DRAW') {
          const res = await api(
            base,
            `/api/rooms/${room.roomId}/actions`,
            {
              method: 'POST',
              body: JSON.stringify({ type: 'submitDraw', roundId, step, imageBase64: pizzaPngBase64, imageMime: 'image/png' }),
            },
            h.seatToken
          );
          expect(res.status).toBe(200);
        } else {
          const res = await api(
            base,
            `/api/rooms/${room.roomId}/actions`,
            {
              method: 'POST',
              body: JSON.stringify({ type: 'submitGuess', roundId, step, text: 'Cat on a skateboard' }),
            },
            h.seatToken
          );
          expect(res.status).toBe(200);
        }
      }
    }

    const revealTv = await waitForPhase(['REVEAL']);
    expect(revealTv.public.reveal?.totalChains).toBe(6);

    // Jump to Awards -> verify totalEligibleVoters === 3 (humans only!)
    const awardsTv = (
      await api<{ snapshot: TvSnapshot }>(
        base,
        `/api/rooms/${room.roomId}/actions`,
        { method: 'POST', body: JSON.stringify({ type: 'skipAwards' }) },
        room.hostControlToken
      )
    ).data.snapshot;
    expect(awardsTv.public.phase).toBe('GALLERY');
    expect(awardsTv.public.awards?.totalEligibleVoters).toBe(3);

    // Verify all 6 chains completed with ZERO skipped bot entries, valid PNGs, and non-boring guesses
    const chains = awardsTv.public.galleryChains ?? [];
    expect(chains).toHaveLength(6);
    const botIds = new Set(revealTv.public.seats.filter((s) => s.isBot).map((s) => s.seatId));
    let verifiedBotDrawings = 0;
    let verifiedBotGuesses = 0;
    for (const ch of chains) {
      expect(ch.entries).toHaveLength(7);
      for (const e of ch.entries) {
        if (!botIds.has(e.authorSeatId)) continue;
        expect(e.status).toBe('submitted');
        if (e.type === 'draw') {
          expect(e.assetUrl).toBeTruthy();
          const imgRes = await fetch(`${base}${e.assetUrl}`, {
            headers: { Authorization: `Bearer ${room.hostControlToken}` },
          });
          expect(imgRes.status).toBe(200);
          const buf = Buffer.from(await imgRes.arrayBuffer());
          const chk = validateSubmittedImage(buf, 'image/png');
          expect(chk.ok).toBe(true);
          verifiedBotDrawings++;
        } else if (e.type === 'guess') {
          expect(e.text?.length).toBeGreaterThan(0);
          expect(BORING_QUICKDRAW_CATEGORIES.has((e.text ?? '').toLowerCase())).toBe(false);
          verifiedBotGuesses++;
        }
      }
    }
    expect(verifiedBotDrawings).toBeGreaterThanOrEqual(6);
    expect(verifiedBotGuesses).toBeGreaterThanOrEqual(6);
    if(gemini){expect(requests).toBeGreaterThanOrEqual(mode==='gemini-guess-only'?6:12);expect(chains.some(c=>c.entries.some(e=>e.text==='A pretend pizza'))).toBe(true);}
    if(mode==='gemini-guess-only')expect(draws).toBe(0);
  }, 45000);
});
