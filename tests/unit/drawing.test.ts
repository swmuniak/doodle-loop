import { describe, expect, it } from 'vitest';
import { ARTBOARD_HEIGHT, ARTBOARD_WIDTH } from '../../shared/constants.js';
import {
  clampViewTransform,
  clientToArtboard,
  opsHaveVisibleInk,
  simplifyPoints,
} from '../../client/src/utils/strokeEngine.js';
import { floodFillImageData } from '../../client/src/utils/floodFill.js';

function makeMockImageData(w: number, h: number, fillRgba: [number, number, number, number] = [255, 255, 255, 255]): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = fillRgba[0];
    data[i * 4 + 1] = fillRgba[1];
    data[i * 4 + 2] = fillRgba[2];
    data[i * 4 + 3] = fillRgba[3];
  }
  return { width: w, height: h, data, colorSpace: 'srgb' } as ImageData;
}

describe('D01 & D02: Drawing math, coordinate hit-testing, and deterministic flood fill', () => {
  it('inverts view zoom and pan transforms accurately across scales 1x–4x', () => {
    const rect = { left: 20, top: 40, width: 360, height: 270 };

    // Center stays exact at any scale with zero pan
    for (const scale of [1, 1.5, 2.5, 4]) {
      const p = clientToArtboard(rect.left + rect.width / 2, rect.top + rect.height / 2, rect, {
        scale,
        tx: 0,
        ty: 0,
      });
      expect(p.x).toBeCloseTo(ARTBOARD_WIDTH / 2, 2);
      expect(p.y).toBeCloseTo(ARTBOARD_HEIGHT / 2, 2);
    }

    // At 2x zoom with +50px horizontal pan, logical origin shifts predictably
    const p2 = clientToArtboard(rect.left + 180 + 50, rect.top + 135, rect, {
      scale: 2,
      tx: 50,
      ty: 0,
    });
    expect(p2.x).toBeCloseTo(ARTBOARD_WIDTH / 2, 2);

    // Clamping prevents panning past artboard edges
    const clamped = clampViewTransform({ scale: 10, tx: 9999, ty: -9999 }, 360, 270);
    expect(clamped.scale).toBe(4);
    expect(clamped.tx).toBeLessThanOrEqual(540);
    expect(clamped.ty).toBeGreaterThanOrEqual(-405);
  });

  it('simplifies dense points without losing endpoints or exceeding caps', () => {
    const dense = Array.from({ length: 2500 }, (_, i) => ({
      x: i * 0.4,
      y: Math.sin(i * 0.05) * 40 + 200,
      p: 0.5,
    }));
    const out = simplifyPoints(dense);
    expect(out.length).toBeLessThanOrEqual(2000);
    expect(out[0]).toEqual(dense[0]);
    expect(out[out.length - 1]).toEqual(dense[dense.length - 1]);
  });

  it('performs bounded contiguous scanline flood fill without crossing dark outlines', () => {
    const img = makeMockImageData(40, 40, [255, 255, 255, 255]);
    // Draw closed black box from (10,10) to (25,25)
    for (let i = 10; i <= 25; i++) {
      for (const [x, y] of [
        [i, 10],
        [i, 25],
        [10, i],
        [25, i],
      ]) {
        const off = (y * 40 + x) * 4;
        img.data[off] = 0;
        img.data[off + 1] = 0;
        img.data[off + 2] = 0;
      }
    }
    const res = floodFillImageData(img, 15, 15, '#D64C40', 32);
    expect(res.changedPixels).toBe(14 * 14);
    // Inside pixel is tomato red
    const inside = (15 * 40 + 15) * 4;
    expect([img.data[inside], img.data[inside + 1], img.data[inside + 2]]).toEqual([0xd6, 0x4c, 0x40]);
    // Outside pixel stayed pure white
    const outside = (5 * 40 + 5) * 4;
    expect([img.data[outside], img.data[outside + 1], img.data[outside + 2]]).toEqual([255, 255, 255]);

    // Filling same color is an instant no-op
    const res2 = floodFillImageData(img, 15, 15, '#D64C40', 32);
    expect(res2.changedPixels).toBe(0);
  });

  it('tracks visible ink correctly across clear, undo, and eraser ops', () => {
    expect(opsHaveVisibleInk([])).toBe(false);
    expect(
      opsHaveVisibleInk([
        { kind: 'stroke', id: '1', tool: 'pencil', color: '#000000', width: 5, opacity: 1, points: [{ x: 10, y: 10, p: 0.5 }] },
        { kind: 'clear', id: '2' },
      ])
    ).toBe(false);
    expect(
      opsHaveVisibleInk([
        { kind: 'clear', id: '1' },
        { kind: 'stroke', id: '2', tool: 'eraser', color: '#FFFFFF', width: 10, opacity: 1, points: [{ x: 10, y: 10, p: 0.5 }] },
      ])
    ).toBe(false);
    expect(
      opsHaveVisibleInk([
        { kind: 'fill', id: '1', color: '#F4C75B', x: 50, y: 50, tolerance: 36 },
      ])
    ).toBe(true);
  });
});
