import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  BORING_QUICKDRAW_CATEGORIES,
  formatQuickDrawLabel,
  FUN_QUICKDRAW_CATEGORIES,
  matchQuickDrawCategories,
  QUICKDRAW_ALL_CATEGORIES,
  QUICKDRAW_COMBO_PROMPTS,
} from '../../shared/quickdrawCatalog.js';
import { loadPromptPack, QUICKDRAW_CHOICES } from '../../shared/prompts.js';
import { validateSubmittedImage } from '../../server/imageValidation.js';
import {
  classifyDrawingBuffer,
  pickBundledQuickDrawSketch,
  renderQuickDrawPngBuffer,
} from '../../server/quickdrawEngine.js';

describe('Quick, Draw! catalog, matcher, renderer & ONNX neural net', () => {
  it('excludes all boring categories from prompts and keeps every combo category valid & fun', () => {
    const funSet = new Set(FUN_QUICKDRAW_CATEGORIES);
    expect(QUICKDRAW_ALL_CATEGORIES.length).toBe(345);
    expect(FUN_QUICKDRAW_CATEGORIES.length).toBeGreaterThanOrEqual(200);

    for (const boring of BORING_QUICKDRAW_CATEGORIES) {
      expect(funSet.has(boring)).toBe(false);
    }

    for (const combo of QUICKDRAW_COMBO_PROMPTS) {
      expect(combo.categories.length).toBeGreaterThanOrEqual(2);
      expect(combo.categories.length).toBeLessThanOrEqual(3);
      for (const cat of combo.categories) {
        expect(funSet.has(cat), `Combo "${combo.text}" uses invalid/boring category "${cat}"`).toBe(true);
      }
    }

    // quickdraw pack ignores custom prompts
    const pack = loadPromptPack('quickdraw', 'family', ['My custom weird prompt']);
    expect(pack.length).toBe(QUICKDRAW_CHOICES.length);
    expect(pack.some((p) => p.text.includes('My custom weird prompt'))).toBe(false);
  });

  it('matches exact combos, multi-word nouns, synonyms, and plurals', () => {
    expect(matchQuickDrawCategories('Cat on a skateboard')).toEqual(['cat', 'skateboard']);
    expect(matchQuickDrawCategories('Campfire, tent & bear')).toEqual(['campfire', 'tent', 'bear']);
    expect(matchQuickDrawCategories('spooky red fire engine')).toEqual(['firetruck']);
    expect(matchQuickDrawCategories('two cute puppies on bikes')).toEqual(['dog', 'bicycle']);
    expect(matchQuickDrawCategories('a giant rocket near the moon')).toEqual(['flying saucer', 'moon']);
    expect(matchQuickDrawCategories('dragon eating pizza slices')).toEqual(['dragon', 'pizza']);
    expect(matchQuickDrawCategories('hot air balloon and lighthouse')).toEqual(['hot air balloon', 'lighthouse']);
  });

  it('renders valid 1024x768 non-blank PNGs for 1, 2, and 3 side-by-side sketches', () => {
    for (const cats of [['cat'], ['cat', 'pizza'], ['campfire', 'tent', 'bear']]) {
      const sketches = cats.map((c) => pickBundledQuickDrawSketch(c, () => 0));
      const png = renderQuickDrawPngBuffer(sketches, () => 0.1);
      const check = validateSubmittedImage(png, 'image/png');
      expect(check.ok).toBe(true);
      if (check.ok) {
        expect(check.width).toBe(1024);
        expect(check.height).toBe(768);
        expect(check.isBlank).toBe(false);
      }
    }
  });

  it('classifies 12 distinct 1024x768 Quick, Draw! PNGs & WebP with >= 10/12 top-1 accuracy, skips boring classes, and splits side-by-side combos', async () => {
    const testCats = [
      'octopus',
      'castle',
      'skateboard',
      'helicopter',
      'bicycle',
      'penguin',
      'pizza',
      'guitar',
      'whale',
      'crab',
      'tent',
      'umbrella',
    ];

    let hits = 0;
    const misses: string[] = [];
    const latencies: number[] = [];

    for (const cat of testCats) {
      const sketch = pickBundledQuickDrawSketch(cat, () => 0);
      const png = renderQuickDrawPngBuffer([sketch], () => 0);
      const t0 = Date.now();
      const pred = await classifyDrawingBuffer(png);
      latencies.push(Date.now() - t0);
      expect(BORING_QUICKDRAW_CATEGORIES.has(pred.categories[0])).toBe(false);
      if (pred.categories.includes(cat)) {
        hits++;
      } else {
        misses.push(`${cat} -> ${pred.text} (${(pred.confidence * 100).toFixed(1)}%)`);
      }
    }

    const avgMs = latencies.reduce((a, b) => a + b, 0) / latencies.length;
    console.log(`ONNX 12-clue benchmark: ${hits}/12 top-1 | avg=${avgMs.toFixed(1)}ms | misses=${misses.join(', ') || 'none'}`);
    expect(hits, `Misses: ${misses.join(', ')}`).toBeGreaterThanOrEqual(10);

    // WebP input check (phones autosave & submit WebP!)
    const catPng = renderQuickDrawPngBuffer([pickBundledQuickDrawSketch('cat', () => 0)], () => 0);
    const catWebp = await sharp(catPng).webp({ quality: 82 }).toBuffer();
    const webpPred = await classifyDrawingBuffer(catWebp);
    expect(webpPred.categories).toContain('cat');
    expect(webpPred.text).toBe(formatQuickDrawLabel('cat'));

    // Side-by-side 2-object combo split check (cat + pizza)
    const comboPng = renderQuickDrawPngBuffer(
      [pickBundledQuickDrawSketch('cat', () => 0), pickBundledQuickDrawSketch('pizza', () => 0)],
      () => 0
    );
    const comboPred = await classifyDrawingBuffer(comboPng);
    console.log('Side-by-side combo guess:', comboPred);
    expect(comboPred.isCombo).toBe(true);
    expect(comboPred.categories).toContain('cat');
    expect(comboPred.categories).toContain('pizza');

    // Save 2 visual samples if scratch dir exists for optional manual inspection
    const scratchDir =
      '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/60fd14ab-0397-4f39-b886-c9d14be4d9e9/scratch';
    if (fs.existsSync(scratchDir)) {
      fs.writeFileSync(path.join(scratchDir, 'sample_combo_2.png'), comboPng);
      const combo3Png = renderQuickDrawPngBuffer(
        [
          pickBundledQuickDrawSketch('campfire', () => 0),
          pickBundledQuickDrawSketch('tent', () => 0),
          pickBundledQuickDrawSketch('bear', () => 0),
        ],
        () => 0.3
      );
      fs.writeFileSync(path.join(scratchDir, 'sample_combo_3.png'), combo3Png);
    }
  }, 30000);
});
