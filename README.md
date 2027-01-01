# Doodle Loop

A browser-based drawing telephone party game for a shared TV host and up to 8 phone or tablet players — plus a standalone Solo Studio.

## Key Features

- **TV host + phone clients**: Zero accounts or app installs. TV creates a room with a 6-character code and inline SVG QR code without occupying a player seat.
- **Strict secret isolation**: Separate server-built schemas for TV snapshots, player snapshots, and disclosed reveal payloads. Drawings are fetched only via Bearer-authenticated room/step/disclosure-checked endpoints (`/api/rooms/:roomId/assets/:assetId`) with `Cache-Control: private, no-store`.
- **Full drawing studio**: Logical `1024×768` white artboard with Pencil, Marker, Highlighter, true Eraser, bounded scanline Bucket Fill, Shapes (Line, Rectangle, Ellipse — outline & filled), Eyedropper, 28 accessible swatches + custom color picker, width presets (`2, 5, 12, 25, 50`) + slider, opacity (`10–100%`), 60-step Undo/Redo, Clear confirmation, two-finger pinch zoom (`1–4×`) & pan with uncommitted-stroke rollback, keyboard drawing fallback, Expand Canvas mode, and debounced draft autosave with local recovery.
- **Zero-interruption mobile touch contract**: Scoped `user-select: none`, `-webkit-user-select: none`, `-webkit-touch-callout: none`, `touch-action: none` on the interactive canvas only, non-passive `touchstart`/`touchmove` prevention strictly on `<canvas>`, `touch-action: manipulation` on tool buttons, and explicit editable carve-outs on nickname, room code, guess, and custom prompt inputs (preserving native caret, selection, clipboard, IME composition, and browser zoom).
- **Modes & settings**: Full Loop (3–8 players), Extended Loop (3–4 players, 2 laps), Two-Player Pass & Twist (2 chains × 6 alternating turns), and Solo Studio (Free Draw, 60s Challenge, Guess the Doodle with 32 original bundled doodles, local gallery, PNG export, Clear History).
- **Show-stopping reveal**: Shuffled chain-by-chain progression, oversized artwork on TV, synchronized phone reaction buttons, host hide/skip/auto-reveal controls, monotonic disclosure boundary on Previous, side-by-side Original vs. Ending comparison, optional tie-friendly awards, and local PNG souvenir strip export (excluding hidden cards).
- **Prompt library**: 184 original curated family-safe prompts across Animals, Everyday Weirdness, Food, Travel, and Winter & Holidays (36+ per category), plus custom starters and 32 original bundled doodles for Solo Guess and disconnect recovery.
- **Durable persistence**: Backed by Firestore Enterprise (`doodle-loop-db`) on Cloud Run via the Firebase Admin SDK (with client-side `firestore.rules` audited to **5/5** denying all direct browser access), plus atomic `FileStore` for local restart durability and `MemoryStore` for fast unit/load testing. Rooms expire after 2 hours idle (24 hours for galleries) or immediately on End Room.

## Live Deployment

- **App URL**: `https://doodle-loop.cloud.run`
- **Repository**: `https://github.com/swmuniak/doodle-loop`
- **Cloud Run service**: `doodle-loop` (`us-west2`, Starter Tier single-instance `--max=1 --no-cpu-boost`)

## Verification Results

| Suite | Scope | Result |
|---|---|---|
| `npm run typecheck` | Strict TypeScript across `shared/`, `server/`, `client/`, `tests/` | Pass (0 errors) |
| `npm run build` | Vite client bundle (`355 KB`, `106.7 KB` gzip) + esbuild server (`172.5 KB`) | Pass |
| `npm run test:unit` | **G01** (500 seeded rounds across 3–8 players), **G02** (2P & extended), prompts/doodles, nicknames, awards, **D01/D02** transforms & scanline flood fill, **D06** image/SVG/size/op safety | **16/16 passed** |
| `npm run test:integration` | **G05** concurrent rooms, **G06** 8-player cap/kick/late join/display-only, **G07** pause/resume/extend/blank/stale/duplicate, **G08** strict secret & asset audit, **D05** `FileStore` restart durability, **P02** 10 rooms × 90 live WS | **4/4 passed** (`p50=68.5ms`, `p95=490.6ms` under 80-player simultaneous burst, `rss=165MB`) |
| `npm run test:e2e` | **G03** full 8-player + TV session, **G08** TV WS secret check, **D03-auto** CSS/event guards, **UI01** 360×640 / 360×800 / 390×844 / 768×1024 / 844×390 / 1280×720 / 1920×1080, **UI02** reveal/comparison/gallery/Play Again, **S01** Solo Studio | **Passed** + 9 visual screenshots & 2 `.webm` recordings inspected |
| `firebase-rules-auditor` | `firestore.rules` read-only security rubric audit | **5/5** (released to `cloud.firestore/doodle-loop-db`) |

## Required Physical-Hardware Checks (Not Run in Headless Sandbox)

Automated Chromium checks cannot fully prove absence of OS-level native sheets. Please test these on real devices at `https://doodle-loop.cloud.run` before declaring family launch acceptance complete:

1. **D03 — Physical Android Chrome long-press checklist**:
   - Open a room draw screen on Android Chrome.
   - Long-press the white canvas, the top prompt strip, and a toolbar button for **2 full seconds** each. Confirm **no** contextual search bottom sheet, text selection handle, or image-save sheet appears.
   - Draw a slow 3-second line and a stationary pressed dot.
   - Pinch-zoom (`1–4×`) with two fingers, pan, then draw with one finger and tap Reset Zoom; confirm no stray marks appear when lifting fingers.
   - Switch to the Guess step and verify the guess text input keeps normal caret movement, selection, clipboard paste, and Gboard/IME typing.
2. **D04 — Physical iOS Safari**:
   - Repeat long-press, pinch, and Apple Pencil drawing tests on iOS Safari and confirm safe-area insets and keyboard clearance above the guess input.
3. **G04 — 4-player family playtest**:
   - Play one complete round with ages 8+ using only the on-screen TV instructions; note whether players understand choosing, drawing, guessing, and reveal pacing without coaching.

## Local Development

```bash
npm install
npm run build
DOODLE_STORE=file npm start
```

Open `http://localhost:8080`.
