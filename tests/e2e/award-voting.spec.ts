// Run from repo root after npm run build:
// Pass --api-only to the generated script when Chromium is unavailable.
// npx esbuild tests/e2e/award-voting.spec.ts --bundle --platform=node --format=esm --packages=external --outfile=dist/award-voting.mjs && node dist/award-voting.mjs
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright-core';
import { createAppServer } from '../../server/app.js';
import { MemoryStore } from '../../server/persistence/memoryStore.js';
import { renderRecoveryPngBuffer } from '../../server/imageValidation.js';
import type { PlayerSnapshot, TvSnapshot } from '../../shared/types.js';

async function run() {
  const app = createAppServer({ store: new MemoryStore(), rateLimitScale: 1000 });
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + (app.server.address() as AddressInfo).port;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    async function request<T>(uri: string, body: object, token?: string): Promise<T> {
      const res = await fetch(base + uri, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      assert.ok(res.ok, uri + ': ' + JSON.stringify(data));
      return data as T;
    }
    const room = await request<{ roomId: string; code: string; hostControlToken: string }>('/api/rooms', {});
    const url = '/api/rooms/' + room.roomId;
    const players = await Promise.all(['Ada', 'Bo', 'Cy'].map(nickname =>
      request<{ seatId: string; seatToken: string }>(`/api/rooms/${room.code}/join`, { nickname, avatarId: 'crayon' })));
    const host = (action: object) => request<{ snapshot: TvSnapshot }>(url + '/actions', action, room.hostControlToken);
    await host({ type: 'updateSettings', settings: { tempo: 'untimed' } });
    let tv = (await host({ type: 'start' })).snapshot.public;
    for (let guard = 0; guard < 20 && tv.phase !== 'REVEAL'; guard++) {
      if (tv.phase === 'INTERSTITIAL') {
        tv = (await host({ type: 'finishStep' })).snapshot.public;
        continue;
      }
      for (const [i, player] of players.entries()) {
        const fields = tv.phase === 'CHOOSE' ? { type: 'submitPrompt', customText: 'Starter ' + i } :
          tv.phase === 'DRAW' ? { type: 'submitDraw', imageBase64: renderRecoveryPngBuffer('doodle-0' + (i + 1)).toString('base64'), imageMime: 'image/png' } :
          { type: 'submitGuess', text: 'Guess ' + i };
        await request(url + '/actions', { ...fields, roundId: tv.roundId, step: tv.step }, player.seatToken);
      }
      tv = (await request<{ snapshot: TvSnapshot }>(url + '/rejoin', {}, room.hostControlToken)).snapshot.public;
      assert.equal(tv.awards, null, 'Award candidates must remain secret before awards');
    }
    assert.equal(tv.phase, 'REVEAL');
    for (let i = 0; i < 10 && tv.phase === 'REVEAL'; i++) {
      tv = (await host({ type: 'revealNextChain' })).snapshot.public;
    }
    assert.equal(tv.phase, 'AWARDS');
    const player = players[0];
    const snap = (await request<{ snapshot: PlayerSnapshot }>(url + '/rejoin', {}, player.seatToken)).snapshot;
    const candidates = snap.public.awards!.candidates.great_doodle.filter(c => c.authorSeatId !== player.seatId);
    assert.ok(candidates.length > 1);
    for (const c of candidates) {
      assert.ok(c.assetUrl);
      const response = await fetch(base + c.assetUrl, { headers: { Authorization: 'Bearer ' + player.seatToken } });
      assert.equal(response.status, 200);
      assert.equal((await fetch(base + c.assetUrl)).status, 401, 'Assets must require authentication');
    }
    // Hidden art is ineligible and cannot be fetched even by a fully disclosed participant.
    const hidden = candidates[0];
    await host({ type: 'revealHide', entryId: hidden.id });
    let currentAwards = (await request<{ snapshot: PlayerSnapshot }>(url + '/rejoin', {}, player.seatToken)).snapshot.public.awards!;
    assert.ok(!currentAwards.candidates.great_doodle.some(c => c.id === hidden.id));
    assert.equal((await fetch(base + hidden.assetUrl!, { headers: { Authorization: 'Bearer ' + player.seatToken } })).status, 403);
    await host({ type: 'revealHide', entryId: hidden.id, hidden: false });
    if (process.argv.includes('--api-only')) {
      for (const c of candidates.slice(0, 2)) {
        const result = await request<{ snapshot: PlayerSnapshot }>(url + '/actions', {
          type: 'voteAward', category: 'great_doodle', candidateId: c.id,
        }, player.seatToken);
        currentAwards = result.snapshot.public.awards!;
        assert.equal(currentAwards.myVotes?.great_doodle, c.id);
        assert.equal(currentAwards.votedCounts.great_doodle, 1);
      }
      console.log('PASS: eligible artwork authorized, hidden and unauthenticated art denied, vote and revision persisted.');
      return;
    }
    browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH || '/usr/bin/chromium',
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
    const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
    await page.goto(`${base}/play/${room.code}#rejoin=${encodeURIComponent(player.seatToken)}`);
    const section = page.locator('[data-award-category="great_doodle"]');
    await section.waitFor({ state: 'visible' });
    const cards = section.locator('[data-award-candidate]');
    assert.equal(await cards.count(), candidates.length, 'No self-votes and no missing eligible artwork');
    for (const card of await cards.all()) {
      const art = card.locator('img');
      await art.waitFor({ state: 'visible' });
      await art.evaluate(img => {
        if (!(img as HTMLImageElement).complete || !(img as HTMLImageElement).naturalWidth) {
          return new Promise<void>((resolve, reject) => {
            img.addEventListener('load', () => resolve(), { once: true });
            img.addEventListener('error', () => reject(Error('Artwork did not decode')), { once: true });
          });
        }
      });
      assert.ok((await art.getAttribute('src'))?.startsWith('blob:'));
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await cards.first().click();
    await cards.first().locator('text=Your vote').waitFor({ state: 'visible' });
    assert.equal(await cards.first().getAttribute('aria-pressed'), 'true');
    await cards.nth(1).click();
    await cards.nth(1).locator('text=Your vote').waitFor({ state: 'visible' });
    assert.equal(await cards.first().getAttribute('aria-pressed'), 'false');
    const voted = (await request<{ snapshot: PlayerSnapshot }>(url + '/rejoin', {}, player.seatToken)).snapshot.public.awards!;
    assert.equal(voted.myVotes?.great_doodle, await cards.nth(1).getAttribute('data-award-candidate'));
    assert.equal(voted.votedCounts.great_doodle, 1);
    console.log('PASS: actual authenticated award artwork rendered; mobile ballot fits, no self-vote, vote and revision persisted.');
  } finally {
    await browser?.close();
    await app.close();
  }
}
void run().catch(err => { console.error(err); process.exitCode = 1; });
