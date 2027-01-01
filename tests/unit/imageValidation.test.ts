import { describe, expect, it } from 'vitest';
import zlib from 'node:zlib';
import {
  renderRecoveryPngBuffer,
  validateStrokeOps,
  validateSubmittedImage,
} from '../../server/imageValidation.js';
import { ARTBOARD_HEIGHT, ARTBOARD_WIDTH, MAX_IMAGE_BYTES } from '../../shared/constants.js';

function makeSolidWhitePng(w = ARTBOARD_WIDTH, h = ARTBOARD_HEIGHT): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h, 255);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

describe('D06: Image and stroke payload safety', () => {
  it('accepts valid 1024x768 recovery PNGs and detects non-blank artwork', () => {
    const png = renderRecoveryPngBuffer('doodle-01');
    const res = validateSubmittedImage(png, 'image/png');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.width).toBe(1024);
      expect(res.height).toBe(768);
      expect(res.mime).toBe('image/png');
      expect(res.isBlank).toBe(false);
    }
  });

  it('detects completely white 1024x768 PNG as blank', () => {
    const white = makeSolidWhitePng();
    const res = validateSubmittedImage(white, 'image/png');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.isBlank).toBe(true);
    }
  });

  it('rejects oversized, SVG/HTML, malformed, and wrong-dimension images', () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    expect(validateSubmittedImage(svg, 'image/svg+xml').ok).toBe(false);
    expect(validateSubmittedImage(svg, 'image/png').ok).toBe(false);

    const huge = Buffer.alloc(MAX_IMAGE_BYTES + 100, 0xaa);
    const hugeRes = validateSubmittedImage(huge, 'image/png');
    expect(hugeRes.ok).toBe(false);
    if (!hugeRes.ok) expect(hugeRes.code).toBe('TOO_LARGE');

    const wrongDim = makeSolidWhitePng(640, 480);
    const dimRes = validateSubmittedImage(wrongDim, 'image/png');
    expect(dimRes.ok).toBe(false);
    if (!dimRes.ok) expect(dimRes.code).toBe('INVALID_DIMENSIONS');

    expect(validateSubmittedImage(Buffer.from('not-an-image-at-all'), 'image/png').ok).toBe(false);
  });

  it('rejects excessive stroke ops and out-of-bounds coordinates', () => {
    const tooMany = Array.from({ length: 401 }, (_, i) => ({
      kind: 'clear',
      id: `c${i}`,
    }));
    expect(validateStrokeOps(tooMany).ok).toBe(false);

    const badFill = [{ kind: 'fill', id: 'f1', color: '#D64C40', x: 5000, y: 100 }];
    expect(validateStrokeOps(badFill).ok).toBe(false);

    const valid = [
      { kind: 'stroke', id: 's1', tool: 'pencil', color: '#17283A', width: 5, opacity: 1, points: [{ x: 10, y: 20, p: 0.5 }] },
    ];
    const ok = validateStrokeOps(valid);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.hasInk).toBe(true);
  });
});
