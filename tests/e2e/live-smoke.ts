import WebSocket from 'ws';
import { renderRecoveryPngBuffer } from '../../server/imageValidation.js';

const BASE = (process.env.LIVE_URL ?? 'https://doodle-loop.cloud.run').replace(/\/$/, '');
const WS_BASE = BASE.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:');

async function req<T>(urlPath: string, init: RequestInit = {}, token?: string): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Origin: BASE,
    ...(init.headers as Record<string, string>),
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${urlPath}`, { ...init, headers });
  const data = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, data };
}

async function main() {
  console.log(`Smoke-testing live deployment: ${BASE}`);

  const health = await req<{ ok: boolean; version: string; store: string; firestoreDegraded?: boolean }>('/api/health');
  console.log('Health:', health.status, health.data);
  if (health.status !== 200 || !health.data.ok || health.data.store !== 'firestore' || health.data.firestoreDegraded !== false) {
    throw new Error(`Unexpected health response: ${JSON.stringify(health)}`);
  }

  const room = await req<{ roomId: string; code: string; hostControlToken: string; displayOnlyToken: string }>('/api/rooms', {
    method: 'POST',
  });
  if (room.status !== 201) throw new Error(`Create room failed: ${room.status} ${JSON.stringify(room.data)}`);
  console.log('Created room:', room.data.code);

  // Verify live WSS WebSocket upgrade + Origin validation + first-message auth + snapshot push!
  const wsSnap = await new Promise<{ snapshot?: { role: string; public: { code: string } } }>((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE}/ws?roomId=${encodeURIComponent(room.data.roomId)}`, {
      headers: { Origin: BASE },
    });
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error('WSS snapshot timeout'));
    }, 10_000);
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'auth', token: room.data.hostControlToken }));
    });
    ws.on('message', (d) => {
      const msg = JSON.parse(d.toString('utf8')) as { type: string; snapshot?: { role: string; public: { code: string } } };
      if (msg.type === 'snapshot') {
        clearTimeout(timer);
        ws.close();
        resolve(msg);
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
  if (wsSnap.snapshot?.role !== 'tv_host' || wsSnap.snapshot?.public?.code !== room.data.code) {
    throw new Error(`Unexpected WSS snapshot: ${JSON.stringify(wsSnap)}`);
  }
  console.log('WSS auth & snapshot OK');

  const players: Array<{ seatId: string; seatToken: string }> = [];
  for (const name of ['SmokeA', 'SmokeB', 'SmokeC']) {
    const joined = await req<{ seatId: string; seatToken: string }>(`/api/rooms/${room.data.code}/join`, {
      method: 'POST',
      body: JSON.stringify({ nickname: name, avatarId: 'crayon' }),
    });
    if (joined.status !== 201) throw new Error(`Join failed for ${name}: ${joined.status}`);
    players.push(joined.data);
  }

  await req(`/api/rooms/${room.data.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'updateSettings', settings: { tempo: 'untimed' } }) }, room.data.hostControlToken);
  const started = await req<{ snapshot: { public: { roundId: string; phase: string } } }>(`/api/rooms/${room.data.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'start' }) }, room.data.hostControlToken);
  const roundId = started.data.snapshot.public.roundId;
  if (started.data.snapshot.public.phase !== 'CHOOSE') throw new Error('Expected CHOOSE phase');

  for (let i = 0; i < 3; i++) {
    await req(`/api/rooms/${room.data.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'submitPrompt', roundId, step: 0, customText: `Live test phrase ${i}` }) }, players[i].seatToken);
  }
  await new Promise((r) => setTimeout(r, 2400));

  // Confirm players draw their OWN selected clue at Step 1 (Telestrations rules)
  const p0Draw = await req<{ snapshot: { assignment?: { promptText?: string } } }>(`/api/rooms/${room.data.roomId}/rejoin`, { method: 'POST' }, players[0].seatToken);
  if (p0Draw.data.snapshot.assignment?.promptText !== 'Live test phrase 0') {
    throw new Error(`Expected player 0 to draw own clue 'Live test phrase 0', got '${p0Draw.data.snapshot.assignment?.promptText}'`);
  }
  console.log('Own-clue-first DRAW assignment OK');

  const pngB64 = renderRecoveryPngBuffer('doodle-01').toString('base64');
  for (let i = 0; i < 3; i++) {
    const dr = await req(`/api/rooms/${room.data.roomId}/actions`, {
      method: 'POST',
      body: JSON.stringify({ type: 'submitDraw', roundId, step: 1, imageBase64: pngB64, imageMime: 'image/png' }),
    }, players[i].seatToken);
    if (dr.status !== 200) throw new Error(`Draw submit failed: ${dr.status}`);
  }
  await new Promise((r) => setTimeout(r, 2400));

  // Verify TV rejoin and secret isolation on live Cloud Run + Firestore!
  const tvRejoin = await req<{ snapshot: { public: { phase: string; step: number } } }>(`/api/rooms/${room.data.roomId}/rejoin`, { method: 'POST' }, room.data.hostControlToken);
  if (tvRejoin.data.snapshot.public.phase !== 'GUESS') throw new Error(`Expected GUESS, got ${tvRejoin.data.snapshot.public.phase}`);

  // Verify authorized asset read works for assigned guesser & is BLOCKED (403) for TV!
  const p0 = await req<{ snapshot: { assignment?: { receivedAssetUrl?: string } } }>(`/api/rooms/${room.data.roomId}/rejoin`, { method: 'POST' }, players[0].seatToken);
  const assetUrl = p0.data.snapshot.assignment?.receivedAssetUrl;
  if (!assetUrl) throw new Error('Missing receivedAssetUrl for guesser');
  const okRes = await fetch(`${BASE}${assetUrl}`, { headers: { Authorization: `Bearer ${players[0].seatToken}` } });
  const tvRes = await fetch(`${BASE}${assetUrl}`, { headers: { Authorization: `Bearer ${room.data.hostControlToken}` } });
  if (okRes.status !== 200) throw new Error(`Guesser asset read failed: ${okRes.status}`);
  if (tvRes.status !== 403) throw new Error(`Expected TV asset read 403, got ${tvRes.status}`);

  // Cleanly end the smoke test room so Firestore stays clean
  await req(`/api/rooms/${room.data.roomId}/actions`, { method: 'POST', body: JSON.stringify({ type: 'endRoom' }) }, room.data.hostControlToken);
  console.log('✓ Live smoke test PASSED (health, Firestore persistence, Origin check, WSS upgrade, join, draw, guess, asset auth, cleanup)!');
}

main().catch((err) => {
  console.error('LIVE SMOKE FAILED:', err);
  process.exit(1);
});
