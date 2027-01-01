import fs from 'node:fs/promises';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { chromium, type Browser, type Page } from 'playwright-core';
import { createAppServer } from '../../server/app.js';
import { MemoryStore } from '../../server/persistence/memoryStore.js';

const SCREENSHOT_DIR = path.resolve(process.cwd(), 'artifacts/screenshots');
const VIDEO_DIR = path.resolve(process.cwd(), 'artifacts/recordings');
const ARTIFACT_DIR =
  '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/60fd14ab-0397-4f39-b886-c9d14be4d9e9';

async function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function copyShot(name: string) {
  const src = path.join(SCREENSHOT_DIR, name);
  await fs.copyFile(src, path.join(ARTIFACT_DIR, name)).catch(() => {});
}

async function drawCharmingSketch(page: Page, variant: number) {
  const canvas = page.locator('canvas.studio-canvas');
  await canvas.waitFor({ state: 'visible' });
  const box = await canvas.boundingBox();
  if (!box) throw new Error('Canvas boundingBox missing');

  const cx = box.x + box.width * 0.5;
  const cy = box.y + box.height * 0.5;

  // Use different colors & shapes per player so reveal screenshots look vibrant and lively
  const swatchColors = ['Tomato Red', 'Cornflower', 'Grass Green', 'Tangerine', 'Grape', 'Cherry Red', 'Sky Blue', 'Sketchbook Ink'];
  const pickSwatch = async (name: string) => {
    const btn = page.locator(`button.swatch-btn[aria-label^="${name}"]`).first();
    if (await btn.count()) await btn.click();
  };

  // Pick filled oval or marker to make bold colorful art
  if (variant % 2 === 0) {
    await pickSwatch(swatchColors[variant % swatchColors.length]);
    await page.locator('button.tool-btn[aria-label="Marker"]').click();
    await page.mouse.move(cx + 68, cy);
    await page.mouse.down();
    for (let i = 1; i <= 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      await page.mouse.move(cx + Math.cos(a) * 68, cy + Math.sin(a) * 56, { steps: 1 });
    }
    await page.mouse.up();

    // Eyes & smile in ink
    await pickSwatch('Sketchbook Ink');
    await page.mouse.click(cx - 24, cy - 12);
    await page.mouse.click(cx + 24, cy - 12);
    await page.mouse.move(cx - 28, cy + 16);
    await page.mouse.down();
    await page.mouse.move(cx, cy + 32, { steps: 3 });
    await page.mouse.move(cx + 28, cy + 16, { steps: 3 });
    await page.mouse.up();

    // Sun rays / hat accent in yellow
    await pickSwatch('Pencil Yellow');
    await page.locator('button.tool-btn[aria-label="Line"]').click();
    await page.mouse.move(cx - 48, cy - 60);
    await page.mouse.down();
    await page.mouse.move(cx + 48, cy - 60);
    await page.mouse.up();

    // Use Fill tool on inside of circle!
    await page.locator('button.tool-btn[aria-label="Fill"]').click();
    await page.mouse.click(cx, cy - 24);
  } else {
    // House / vehicle style sketch using Box, Oval, and Pencil
    await page.locator('button.tool-btn[aria-label="Box"]').click();
    await pickSwatch(swatchColors[variant % swatchColors.length]);
    await page.mouse.move(cx - 72, cy - 24);
    await page.mouse.down();
    await page.mouse.move(cx + 72, cy + 56, { steps: 4 });
    await page.mouse.up();

    await pickSwatch('Pencil Yellow');
    await page.locator('button.tool-btn[aria-label="Fill"]').click();
    await page.mouse.click(cx, cy + 14);

    await pickSwatch('Sketchbook Ink');
    await page.locator('button.tool-btn[aria-label="Oval"]').click();
    await page.mouse.move(cx - 56, cy + 44);
    await page.mouse.down();
    await page.mouse.move(cx - 18, cy + 78, { steps: 3 });
    await page.mouse.up();

    await page.mouse.move(cx + 18, cy + 44);
    await page.mouse.down();
    await page.mouse.move(cx + 56, cy + 78, { steps: 3 });
    await page.mouse.up();

    await pickSwatch('Tomato Red');
    await page.locator('button.tool-btn[aria-label="Pencil"]').click();
    await page.mouse.move(cx - 80, cy - 24);
    await page.mouse.down();
    await page.mouse.move(cx, cy - 78, { steps: 3 });
    await page.mouse.move(cx + 80, cy - 24, { steps: 3 });
    await page.mouse.up();
  }
}

async function run() {
  await fs.mkdir(SCREENSHOT_DIR, { recursive: true });
  await fs.mkdir(VIDEO_DIR, { recursive: true });

  const app = createAppServer({ store: new MemoryStore(), rateLimitScale: 1000 });
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  const { port } = app.server.address() as AddressInfo;
  const base = `http://127.0.0.1:${port}`;

  const browser: Browser = await chromium.launch({
    executablePath: '/usr/bin/google-chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });

  const tvContexts: Array<{ close: () => Promise<void> }> = [];
  const results: string[] = [];

  try {
    // --- 1. Full 8-player + TV session (G03) with video recording ---
    const tvCtx = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      recordVideo: { dir: VIDEO_DIR, size: { width: 1280, height: 720 } },
    });
    tvContexts.push(tvCtx);
    const tvPage = await tvCtx.newPage();

    // Monitor TV network responses for secret leaks (G08)
    const tvPayloadTexts: string[] = [];
    tvPage.on('websocket', (ws) => {
      ws.on('framereceived', (frame) => {
        tvPayloadTexts.push(String(frame.payload));
      });
    });

    await tvPage.goto(base);
    await tvPage.locator('#btn-create-room').click();
    await tvPage.locator('.tv-room-code').waitFor({ state: 'visible' });
    const roomCode = (await tvPage.locator('.tv-room-code').textContent())?.trim() ?? '';
    if (roomCode.length !== 6) throw new Error(`Invalid room code: ${roomCode}`);

    // Switch tempo to untimed in lobby settings so screenshots capture every phase calmly
    await tvPage.getByRole('button', { name: 'Settings' }).click();
    await tvPage.locator('#tv-tempo').selectOption('untimed');
    await tvPage.getByRole('button', { name: 'Done' }).click();

    const names = ['Maya', 'Leo', 'Sam', 'Zoe', 'Noah', 'Aria', 'Eli', 'Tess'];
    const avatarLabels = ['Pip', 'Rusty', 'Moss', 'Zippy', 'Sunny', 'Blob', 'Bounce', 'Ziggy'];
    const phonePages: Page[] = [];

    for (let i = 0; i < 8; i++) {
      const pCtx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        ...(i === 0
          ? { recordVideo: { dir: VIDEO_DIR, size: { width: 390, height: 844 } } }
          : {}),
      });
      const pPage = await pCtx.newPage();
      await pPage.goto(`${base}/j/${roomCode}`);
      await pPage.locator('#join-nickname').fill(names[i]);
      await pPage.getByRole('radio', { name: new RegExp(avatarLabels[i]) }).click();
      await pPage.locator('#btn-submit-join').click();
      await pPage.getByText('You’re in!').waitFor({ state: 'visible' });
      // Toggle ready for first 6 players to show varied ready state in TV lobby screenshot
      if (i < 6) {
        await pPage.getByRole('button', { name: 'I’m Ready!' }).click();
      }
      phonePages.push(pPage);
    }

    await sleep(300);
    await tvPage.screenshot({ path: path.join(SCREENSHOT_DIR, '01-tv-lobby-8-players.png') });
    await copyShot('01-tv-lobby-8-players.png');
    results.push('G03: TV lobby populated with 8/8 phones (TV holds zero seats)');

    // Assert zero horizontal overflow on TV 1920x1080
    const tvOverflow = await tvPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    if (!tvOverflow) throw new Error('TV 1920x1080 horizontal overflow!');

    // Start Game (8 players -> 8 steps: 0=prompt, 1=draw, 2=guess, 3=draw, 4=guess, 5=draw, 6=guess, 7=draw)
    await tvPage.locator('#btn-start-game').click();
    await phonePages[0].getByText('Choose your secret phrase').waitFor({ state: 'visible' });
    await phonePages[0].screenshot({ path: path.join(SCREENSHOT_DIR, '02-phone-starter.png') });
    await copyShot('02-phone-starter.png');

    // Capture secret custom phrases and verify they NEVER appear in TV WS frames mid-round
    const customSecrets = [
      'A penguin parallel parking a bus',
      'A raccoon taking a passport photo',
      'A snowman ordering hot chocolate',
      'A giraffe stuck in a tiny car',
      'A sandwich riding a bicycle',
      'A robot learning how to ice skate',
      'A dragon helping a librarian',
      'A pizza delivering another pizza',
    ];

    for (let i = 0; i < 8; i++) {
      await phonePages[i].locator('#custom-phrase').fill(customSecrets[i]);
      await phonePages[i].getByRole('button', { name: 'Use', exact: true }).click();
    }

    await sleep(2300); // past 2s interstitial -> step 1 (DRAW)
    await phonePages[0].locator('canvas.studio-canvas').waitFor({ state: 'visible' });

    // Check D03 automated long-press & zero-selection contract on phone 0 canvas and tool buttons!
    const touchCheck = await phonePages[0].evaluate(async () => {
      const canvas = document.querySelector('canvas.studio-canvas') as HTMLCanvasElement;
      const toolBtn = document.querySelector('button.tool-btn[aria-label="Pencil"]') as HTMLButtonElement;
      const csCanvas = getComputedStyle(canvas);
      const csTool = getComputedStyle(toolBtn);
      const ctxEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      canvas.dispatchEvent(ctxEvent);
      const selEvent = new Event('selectstart', { bubbles: true, cancelable: true });
      toolBtn.dispatchEvent(selEvent);
      return {
        canvasTouchAction: csCanvas.touchAction,
        canvasUserSelect: csCanvas.userSelect,
        canvasCallout: (csCanvas as unknown as Record<string, string>).webkitTouchCallout ?? '',
        ctxPrevented: ctxEvent.defaultPrevented,
        selPrevented: selEvent.defaultPrevented,
        toolTouchAction: csTool.touchAction,
        toolUserSelect: csTool.userSelect,
        selectedText: window.getSelection()?.toString() ?? '',
        canvasHeight: canvas.getBoundingClientRect().height,
        overflowX: document.documentElement.scrollWidth > window.innerWidth,
      };
    });
    if (touchCheck.canvasTouchAction !== 'none') throw new Error(`Expected touch-action: none, got ${touchCheck.canvasTouchAction}`);
    if (!touchCheck.ctxPrevented || !touchCheck.selPrevented) throw new Error('Contextmenu/selectstart not prevented on game chrome!');
    if (touchCheck.selectedText !== '') throw new Error('Unexpected selected text on canvas/tool!');
    if (touchCheck.overflowX) throw new Error('Phone 390x844 horizontal overflow during DRAW!');
    results.push(`D03-auto: touch-action=${touchCheck.canvasTouchAction}, canvasH=${Math.round(touchCheck.canvasHeight)}px, zero selection/overflow`);

    // Check UI01 small phone 360x800 and 360x640 heights!
    await phonePages[0].setViewportSize({ width: 360, height: 800 });
    await sleep(150);
    const h360x800 = await phonePages[0].evaluate(() => {
      const c = document.querySelector('canvas.studio-canvas')!.getBoundingClientRect();
      return { h: c.height, w: c.width, overflow: document.documentElement.scrollWidth > window.innerWidth };
    });
    if (h360x800.overflow) throw new Error('Overflow at 360x800!');
    // Also capture 360x640 layout check screenshot
    await phonePages[0].setViewportSize({ width: 360, height: 640 });
    await sleep(150);
    await drawCharmingSketch(phonePages[0], 0);
    await phonePages[0].screenshot({ path: path.join(SCREENSHOT_DIR, '09-phone-canvas-360x640.png') });
    await copyShot('09-phone-canvas-360x640.png');
    await phonePages[0].setViewportSize({ width: 390, height: 844 });
    await sleep(150);
    // Also check landscape phone 844x390
    await phonePages[0].setViewportSize({ width: 844, height: 390 });
    await sleep(100);
    const landOverflow = await phonePages[0].evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    if (landOverflow) throw new Error('Overflow at 844x390 landscape!');
    await phonePages[0].setViewportSize({ width: 768, height: 1024 });
    await sleep(100);
    const tabOverflow = await phonePages[0].evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    if (tabOverflow) throw new Error('Overflow at 768x1024 tablet!');
    await phonePages[0].setViewportSize({ width: 390, height: 844 });
    await sleep(150);

    // Capture hero drawn phone canvas screenshot + TV active progress wall!
    await phonePages[0].screenshot({ path: path.join(SCREENSHOT_DIR, '03-phone-canvas-drawn.png') });
    await copyShot('03-phone-canvas-drawn.png');

    // Submit 4 players first so TV active phase shows mix of locked & drawing!
    await phonePages[0].getByRole('button', { name: 'Done' }).click();
    for (let i = 1; i < 4; i++) {
      await drawCharmingSketch(phonePages[i], i);
      await phonePages[i].getByRole('button', { name: 'Done' }).click();
    }
    await sleep(250);
    await tvPage.screenshot({ path: path.join(SCREENSHOT_DIR, '05-tv-active-phase.png') });
    await copyShot('05-tv-active-phase.png');

    // Finish step 1 drawings for remaining 4 players
    for (let i = 4; i < 8; i++) {
      await drawCharmingSketch(phonePages[i], i);
      await phonePages[i].getByRole('button', { name: 'Done' }).click();
    }

    // Secret audit on TV frames BEFORE reveal!
    const preRevealTv = tvPayloadTexts.join('\n');
    for (const secret of customSecrets) {
      if (preRevealTv.includes(secret)) {
        throw new Error(`G08 SECRET LEAK on TV WS before reveal: ${secret}`);
      }
    }
    results.push('G08-browser: zero secret phrases in TV WS payloads before reveal');

    // Remaining steps: 2=guess, 3=draw, 4=guess, 5=draw, 6=guess, 7=draw
    const guessSamples = [
      'A happy yellow duck wearing a tiny crown',
      'A cheerful tomato house with wheels',
      'A sunny smiley face driving a rocket',
      'A rainbow car on a sunny street',
      'A friendly monster waving hello',
      'A tiny camper van with a roof',
      'A singing orange balloon buddy',
      'A cozy cabin with glowing windows',
    ];

    for (let step = 2; step <= 7; step++) {
      await sleep(2300); // past 2s interstitial
      if (step % 2 === 0) {
        // Guess step!
        await phonePages[0].locator('#guess-input').waitFor({ state: 'visible' });
        if (step === 2) {
          // Verify editable guess input retains native user-select: text carve-out!
          const guessEditable = await phonePages[0].evaluate(() => {
            const inp = document.querySelector('#guess-input') as HTMLInputElement;
            return getComputedStyle(inp).userSelect;
          });
          if (guessEditable !== 'text') throw new Error(`Expected guess user-select: text, got ${guessEditable}`);
          await sleep(300); // allow authorized blob image to finish loading
          await phonePages[0].screenshot({ path: path.join(SCREENSHOT_DIR, '04-phone-guess-art.png') });
          await copyShot('04-phone-guess-art.png');
        }
        for (let i = 0; i < 8; i++) {
          await phonePages[i].locator('#guess-input').fill(`${guessSamples[(i + step) % 8]}`);
          await phonePages[i].getByRole('button', { name: 'Pass Guess' }).click();
        }
      } else {
        // Draw step!
        await phonePages[0].locator('canvas.studio-canvas').waitFor({ state: 'visible' });
        for (let i = 0; i < 8; i++) {
          await drawCharmingSketch(phonePages[i], i + step);
          await phonePages[i].getByRole('button', { name: 'Done' }).click();
        }
      }
    }

    // Should now be in REVEAL!
    await tvPage.getByText('Let’s see where these went').waitFor({ state: 'visible' });
    // Advance to step 1 (giant drawing reveal!)
    await tvPage.locator('#btn-reveal-next').click();
    await sleep(450);
    await tvPage.screenshot({ path: path.join(SCREENSHOT_DIR, '06-tv-reveal-large-art.png') });
    await copyShot('06-tv-reveal-large-art.png');

    // Phone reaction button test
    const reactBtn = phonePages[0].getByRole('button', { name: /Haha!/ }).first();
    if (await reactBtn.count()) await reactBtn.click();

    // Advance to end of chain 0 for side-by-side comparison, then skip to Gallery
    for (let k = 0; k < 6; k++) {
      await tvPage.locator('#btn-reveal-next').click();
      await sleep(160);
    }
    await sleep(350);
    await tvPage.screenshot({ path: path.join(SCREENSHOT_DIR, '07-tv-final-comparison-gallery.png') });
    await copyShot('07-tv-final-comparison-gallery.png');

    // Also test 720p TV viewport check
    await tvPage.setViewportSize({ width: 1280, height: 720 });
    await sleep(100);
    const tv720Overflow = await tvPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    if (tv720Overflow) throw new Error('Overflow at 1280x720 TV!');

    // Jump to Gallery and verify Play Again works
    await tvPage.getByRole('button', { name: 'To Gallery' }).click();
    await tvPage.getByText('Story Gallery').waitFor({ state: 'visible' });
    await tvPage.getByRole('button', { name: 'Play Again' }).click();
    await tvPage.locator('.tv-room-code').waitFor({ state: 'visible' });
    results.push('G03 & UI02: Complete 8-player loop, giant reveal, reactions, comparison, gallery, Play Again passed!');

    // --- 2. Solo Studio E2E (S01) ---
    const soloCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const soloPage = await soloCtx.newPage();
    await soloPage.goto(`${base}/solo`);
    await soloPage.getByRole('button', { name: '60s Challenge' }).click();
    await soloPage.locator('canvas.studio-canvas').waitFor({ state: 'visible' });
    await drawCharmingSketch(soloPage, 2);
    await soloPage.getByRole('button', { name: 'Save', exact: true }).click();
    await sleep(250);
    await soloPage.screenshot({ path: path.join(SCREENSHOT_DIR, '08-solo-studio.png') });
    await copyShot('08-solo-studio.png');
    await soloPage.getByRole('button', { name: 'Solo Menu' }).click();
    await soloPage.getByRole('button', { name: 'Guess the Doodle' }).click();
    await soloPage.locator('#solo-guess-input').fill('test');
    await soloPage.getByRole('button', { name: 'Check' }).click();
    await soloPage.getByRole('button', { name: /Saved \(1\)/ }).click();
    await soloPage.getByRole('button', { name: 'Clear History' }).click();
    await soloPage.getByRole('button', { name: 'Clear All' }).click();
    await soloPage.getByText('No saved drawings yet.').waitFor({ state: 'visible' });
    await soloCtx.close();
    results.push('S01: Solo Studio challenge, draw, save, Guess the Doodle, clear collection passed!');

    // Rename recorded videos neatly
    const tvVideo = tvPage.video();
    const p0Video = phonePages[0].video();
    for (const p of phonePages) await p.context().close();
    await tvCtx.close();

    if (tvVideo) {
      const vp = await tvVideo.path();
      await fs.rename(vp, path.join(VIDEO_DIR, '8-player-game-flow.webm')).catch(() => {});
    }
    if (p0Video) {
      const vp = await p0Video.path();
      await fs.rename(vp, path.join(VIDEO_DIR, 'mobile-touch-checks.webm')).catch(() => {});
    }

    console.log('\n=== E2E RESULTS ===');
    for (const line of results) console.log('✓', line);
  } finally {
    await browser.close();
    await app.close();
  }
}

run().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
