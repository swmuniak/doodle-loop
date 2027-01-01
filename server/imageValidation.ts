import zlib from 'node:zlib';
import {
  ARTBOARD_HEIGHT,
  ARTBOARD_WIDTH,
  MAX_DRAFT_JSON_BYTES,
  MAX_DRAFT_OPS,
  MAX_IMAGE_BYTES,
  MAX_POINTS_PER_STROKE,
  MAX_TOTAL_POINTS,
} from '../shared/constants.js';
import { getBundledDoodleById } from '../shared/bundledDoodles.js';
import type { DrawingOp } from '../shared/types.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const FORBIDDEN_SNIPPETS = ['<svg', '<script', '<!doctype', '<html', '<?xml', 'javascript:', 'file://'];
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export interface ImageValidationResult {
  ok: true;
  mime: 'image/png' | 'image/webp';
  width: number;
  height: number;
  isBlank: boolean;
}

export interface ImageValidationError {
  ok: false;
  code: 'TOO_LARGE' | 'INVALID_FORMAT' | 'INVALID_DIMENSIONS' | 'FORBIDDEN_CONTENT';
  message: string;
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function parsePngInfo(buf: Buffer): { width: number; height: number; isBlank: boolean } | null {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idatChunks: Buffer[] = [];
  let sawIhdr = false;
  let sawIend = false;

  while (offset + 8 <= buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buf.length) return null;

    if (type === 'IHDR') {
      if (length !== 13) return null;
      width = buf.readUInt32BE(dataStart);
      height = buf.readUInt32BE(dataStart + 4);
      bitDepth = buf[dataStart + 8];
      colorType = buf[dataStart + 9];
      interlace = buf[dataStart + 12];
      sawIhdr = true;
    } else if (type === 'IDAT') {
      idatChunks.push(buf.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      sawIend = true;
      break;
    }
    offset = dataEnd + 4;
  }

  if (!sawIhdr || !sawIend || width <= 0 || height <= 0 || idatChunks.length === 0) {
    return null;
  }

  let isBlank = false;
  // Decode 8-bit RGB/RGBA non-interlaced PNGs to detect completely white/transparent canvases
  if (width === ARTBOARD_WIDTH && height === ARTBOARD_HEIGHT && bitDepth === 8 && interlace === 0 && (colorType === 2 || colorType === 6)) {
    try {
      const bpp = colorType === 6 ? 4 : 3;
      const rowBytes = width * bpp;
      const inflated = zlib.inflateSync(Buffer.concat(idatChunks), {
        maxOutputLength: (rowBytes + 1) * height + 1024,
      });
      if (inflated.length >= (rowBytes + 1) * height) {
        const prevRow = Buffer.alloc(rowBytes);
        const curRow = Buffer.alloc(rowBytes);
        let nonWhitePixels = 0;
        const threshold = 246;
        for (let y = 0; y < height; y++) {
          const base = y * (rowBytes + 1);
          const filter = inflated[base];
          for (let i = 0; i < rowBytes; i++) {
            const raw = inflated[base + 1 + i];
            const left = i >= bpp ? curRow[i - bpp] : 0;
            const up = prevRow[i];
            const upLeft = i >= bpp ? prevRow[i - bpp] : 0;
            let val = raw;
            if (filter === 1) val = (raw + left) & 0xff;
            else if (filter === 2) val = (raw + up) & 0xff;
            else if (filter === 3) val = (raw + Math.floor((left + up) / 2)) & 0xff;
            else if (filter === 4) val = (raw + paethPredictor(left, up, upLeft)) & 0xff;
            curRow[i] = val;
          }
          // Sample every 2nd pixel horizontally for speed (~390k checks worst case, instant exit on first ink)
          for (let x = 0; x < width; x += 2) {
            const idx = x * bpp;
            const r = curRow[idx];
            const g = curRow[idx + 1];
            const b = curRow[idx + 2];
            const a = bpp === 4 ? curRow[idx + 3] : 255;
            if (a > 20 && (r < threshold || g < threshold || b < threshold)) {
              nonWhitePixels++;
              if (nonWhitePixels >= 4) {
                return { width, height, isBlank: false };
              }
            }
          }
          curRow.copy(prevRow);
        }
        isBlank = nonWhitePixels < 4;
      }
    } catch {
      // Corrupt zlib stream fails validation
      return null;
    }
  }

  return { width, height, isBlank };
}

function parseWebpDimensions(buf: Buffer): { width: number; height: number } | null {
  if (
    buf.length < 30 ||
    buf.subarray(0, 4).toString('ascii') !== 'RIFF' ||
    buf.subarray(8, 12).toString('ascii') !== 'WEBP'
  ) {
    return null;
  }
  const chunkType = buf.subarray(12, 16).toString('ascii');
  if (chunkType === 'VP8X' && buf.length >= 30) {
    const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
    const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    return { width: w, height: h };
  }
  if (chunkType === 'VP8L' && buf.length >= 25 && buf[20] === 0x2f) {
    const b0 = buf[21];
    const b1 = buf[22];
    const b2 = buf[23];
    const b3 = buf[24];
    const w = 1 + (((b1 & 0x3f) << 8) | b0);
    const h = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    return { width: w, height: h };
  }
  if (chunkType === 'VP8 ' && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
    const w = buf.readUInt16LE(26) & 0x3fff;
    const h = buf.readUInt16LE(28) & 0x3fff;
    return { width: w, height: h };
  }
  return null;
}

export function validateSubmittedImage(
  buffer: Buffer,
  declaredMime?: string
): ImageValidationResult | ImageValidationError {
  if (!Buffer.isBuffer(buffer) || buffer.length < 32) {
    return { ok: false, code: 'INVALID_FORMAT', message: 'Image payload is empty or truncated.' };
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    return { ok: false, code: 'TOO_LARGE', message: 'Image exceeds the 1 MB hard limit.' };
  }

  // Reject SVG / HTML / script / URI smuggling in first 256 bytes
  const headText = buffer.subarray(0, Math.min(256, buffer.length)).toString('utf8').toLowerCase();
  for (const snippet of FORBIDDEN_SNIPPETS) {
    if (headText.includes(snippet)) {
      return { ok: false, code: 'FORBIDDEN_CONTENT', message: 'SVG, HTML, and URL payloads are not allowed.' };
    }
  }
  if (declaredMime && !['image/png', 'image/webp'].includes(declaredMime.toLowerCase().split(';')[0].trim())) {
    return { ok: false, code: 'INVALID_FORMAT', message: 'Only PNG and WebP drawings are supported.' };
  }

  const png = parsePngInfo(buffer);
  if (png) {
    if (png.width !== ARTBOARD_WIDTH || png.height !== ARTBOARD_HEIGHT) {
      return {
        ok: false,
        code: 'INVALID_DIMENSIONS',
        message: `Artwork must be ${ARTBOARD_WIDTH}x${ARTBOARD_HEIGHT} pixels.`,
      };
    }
    return { ok: true, mime: 'image/png', width: png.width, height: png.height, isBlank: png.isBlank };
  }

  const webp = parseWebpDimensions(buffer);
  if (webp) {
    if (webp.width !== ARTBOARD_WIDTH || webp.height !== ARTBOARD_HEIGHT) {
      return {
        ok: false,
        code: 'INVALID_DIMENSIONS',
        message: `Artwork must be ${ARTBOARD_WIDTH}x${ARTBOARD_HEIGHT} pixels.`,
      };
    }
    return { ok: true, mime: 'image/webp', width: webp.width, height: webp.height, isBlank: false };
  }

  return { ok: false, code: 'INVALID_FORMAT', message: 'Unrecognized or malformed PNG/WebP image.' };
}

export function validateStrokeOps(raw: unknown): { ok: true; ops: DrawingOp[]; hasInk: boolean } | { ok: false; message: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, message: 'Draft operations must be an array.' };
  }
  if (raw.length > MAX_DRAFT_OPS) {
    return { ok: false, message: `Too many drawing operations (max ${MAX_DRAFT_OPS}).` };
  }
  const serializedLen = Buffer.byteLength(JSON.stringify(raw), 'utf8');
  if (serializedLen > MAX_DRAFT_JSON_BYTES) {
    return { ok: false, message: 'Drawing operation history exceeds size limit.' };
  }

  let totalPoints = 0;
  let lastClearIdx = -1;
  const ops: DrawingOp[] = [];

  for (let i = 0; i < raw.length; i++) {
    const item = raw[i] as Record<string, unknown>;
    if (!item || typeof item !== 'object') {
      return { ok: false, message: 'Invalid drawing op entry.' };
    }
    const id = typeof item.id === 'string' && item.id.length <= 64 ? item.id : `op-${i}`;
    if (item.kind === 'clear') {
      ops.push({ kind: 'clear', id });
      lastClearIdx = i;
      continue;
    }
    if (typeof item.color !== 'string' || !HEX_COLOR_RE.test(item.color)) {
      return { ok: false, message: 'Invalid color hex value.' };
    }
    if (item.kind === 'fill') {
      const x = Number(item.x);
      const y = Number(item.y);
      const tolerance = Number(item.tolerance ?? 36);
      if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x >= ARTBOARD_WIDTH || y < 0 || y >= ARTBOARD_HEIGHT) {
        return { ok: false, message: 'Fill coordinates out of bounds.' };
      }
      if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance > 128) {
        return { ok: false, message: 'Invalid fill tolerance.' };
      }
      ops.push({ kind: 'fill', id, color: item.color, x: Math.round(x), y: Math.round(y), tolerance });
      continue;
    }
    if (item.kind === 'shape') {
      if (!['line', 'rect', 'ellipse'].includes(String(item.tool))) {
        return { ok: false, message: 'Invalid shape tool.' };
      }
      const width = Number(item.width);
      const opacity = Number(item.opacity);
      const x1 = Number(item.x1);
      const y1 = Number(item.y1);
      const x2 = Number(item.x2);
      const y2 = Number(item.y2);
      if (
        !Number.isFinite(width) || width < 1 || width > 80 ||
        !Number.isFinite(opacity) || opacity < 0.05 || opacity > 1 ||
        ![x1, y1, x2, y2].every((v) => Number.isFinite(v) && v >= -64 && v <= ARTBOARD_WIDTH + 64)
      ) {
        return { ok: false, message: 'Shape parameters out of bounds.' };
      }
      ops.push({
        kind: 'shape',
        id,
        tool: item.tool as 'line' | 'rect' | 'ellipse',
        color: item.color,
        width,
        opacity,
        filled: Boolean(item.filled),
        x1,
        y1,
        x2,
        y2,
      });
      continue;
    }
    if (item.kind === 'stroke') {
      if (!['pencil', 'marker', 'highlighter', 'eraser'].includes(String(item.tool))) {
        return { ok: false, message: 'Invalid stroke tool.' };
      }
      const width = Number(item.width);
      const opacity = Number(item.opacity);
      if (!Number.isFinite(width) || width < 1 || width > 100 || !Number.isFinite(opacity) || opacity < 0.05 || opacity > 1) {
        return { ok: false, message: 'Stroke width or opacity out of bounds.' };
      }
      if (!Array.isArray(item.points) || item.points.length < 1 || item.points.length > MAX_POINTS_PER_STROKE) {
        return { ok: false, message: 'Invalid stroke point count.' };
      }
      totalPoints += item.points.length;
      if (totalPoints > MAX_TOTAL_POINTS) {
        return { ok: false, message: 'Too many total stroke points.' };
      }
      const points = item.points.map((pt: unknown) => {
        const p = pt as Record<string, unknown>;
        const x = Number(p?.x);
        const y = Number(p?.y);
        const pr = Number(p?.p ?? 0.5);
        return {
          x: Math.max(-64, Math.min(ARTBOARD_WIDTH + 64, Number.isFinite(x) ? x : 0)),
          y: Math.max(-64, Math.min(ARTBOARD_HEIGHT + 64, Number.isFinite(y) ? y : 0)),
          p: Math.max(0.05, Math.min(1, Number.isFinite(pr) ? pr : 0.5)),
        };
      });
      ops.push({
        kind: 'stroke',
        id,
        tool: item.tool as 'pencil' | 'marker' | 'highlighter' | 'eraser',
        color: item.color,
        width,
        opacity,
        points,
      });
      continue;
    }
    return { ok: false, message: 'Unknown drawing operation kind.' };
  }

  let hasInk = false;
  for (let i = lastClearIdx + 1; i < ops.length; i++) {
    const op = ops[i];
    if (op.kind === 'stroke' && op.tool !== 'eraser') {
      hasInk = true;
      break;
    }
    if (op.kind === 'shape' || op.kind === 'fill') {
      hasInk = true;
      break;
    }
  }

  return { ok: true, ops, hasInk };
}

// --- Pure-Node PNG encoder for deterministic 1024x768 recovery sketches ---
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [
    parseInt(h.slice(0, 2), 16) || 0,
    parseInt(h.slice(2, 4), 16) || 0,
    parseInt(h.slice(4, 6), 16) || 0,
  ];
}

const recoveryCache = new Map<string, Buffer>();

export function renderRecoveryPngBuffer(doodleId: string): Buffer {
  const cached = recoveryCache.get(doodleId);
  if (cached) return cached;

  const doodle = getBundledDoodleById(doodleId);
  const w = ARTBOARD_WIDTH;
  const h = ARTBOARD_HEIGHT;
  const stride = w * 3;
  const pixels = Buffer.alloc(stride * h, 255); // solid white background

  const setPixel = (x: number, y: number, r: number, g: number, b: number) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= w || iy < 0 || iy >= h) return;
    const off = iy * stride + ix * 3;
    pixels[off] = r;
    pixels[off + 1] = g;
    pixels[off + 2] = b;
  };

  const fillDisk = (cx: number, cy: number, r: number, rgb: [number, number, number]) => {
    const r2 = r * r;
    const minY = Math.max(0, Math.floor(cy - r));
    const maxY = Math.min(h - 1, Math.ceil(cy + r));
    const minX = Math.max(0, Math.floor(cx - r));
    const maxX = Math.min(w - 1, Math.ceil(cx + r));
    for (let y = minY; y <= maxY; y++) {
      const dy = y - cy;
      for (let x = minX; x <= maxX; x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy <= r2) {
          setPixel(x, y, rgb[0], rgb[1], rgb[2]);
        }
      }
    }
  };

  const drawSegment = (x1: number, y1: number, x2: number, y2: number, width: number, rgb: [number, number, number]) => {
    const dist = Math.hypot(x2 - x1, y2 - y1);
    const steps = Math.max(1, Math.ceil(dist / Math.max(1, width * 0.25)));
    const rad = Math.max(1, width / 2);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      fillDisk(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, rad, rgb);
    }
  };

  const fillEllipse = (cx: number, cy: number, rx: number, ry: number, rgb: [number, number, number]) => {
    const minY = Math.max(0, Math.floor(cy - ry));
    const maxY = Math.min(h - 1, Math.ceil(cy + ry));
    const minX = Math.max(0, Math.floor(cx - rx));
    const maxX = Math.min(w - 1, Math.ceil(cx + rx));
    for (let y = minY; y <= maxY; y++) {
      const ny = (y - cy) / Math.max(1, ry);
      for (let x = minX; x <= maxX; x++) {
        const nx = (x - cx) / Math.max(1, rx);
        if (nx * nx + ny * ny <= 1) setPixel(x, y, rgb[0], rgb[1], rgb[2]);
      }
    }
  };

  const strokeEllipse = (cx: number, cy: number, rx: number, ry: number, width: number, rgb: [number, number, number]) => {
    const segs = 96;
    for (let i = 0; i < segs; i++) {
      const a1 = (i / segs) * Math.PI * 2;
      const a2 = ((i + 1) / segs) * Math.PI * 2;
      drawSegment(
        cx + Math.cos(a1) * rx,
        cy + Math.sin(a1) * ry,
        cx + Math.cos(a2) * rx,
        cy + Math.sin(a2) * ry,
        width,
        rgb
      );
    }
  };

  const fillRect = (rx: number, ry: number, rw: number, rh: number, rgb: [number, number, number]) => {
    const x0 = Math.max(0, Math.floor(rx));
    const y0 = Math.max(0, Math.floor(ry));
    const x1 = Math.min(w - 1, Math.ceil(rx + rw));
    const y1 = Math.min(h - 1, Math.ceil(ry + rh));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        setPixel(x, y, rgb[0], rgb[1], rgb[2]);
      }
    }
  };

  const fillPoly = (pts: Array<[number, number]>, rgb: [number, number, number]) => {
    if (pts.length < 3) return;
    let minY = h;
    let maxY = 0;
    for (const [, y] of pts) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const yStart = Math.max(0, Math.floor(minY));
    const yEnd = Math.min(h - 1, Math.ceil(maxY));
    for (let y = yStart; y <= yEnd; y++) {
      const intersections: number[] = [];
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i];
        const [xj, yj] = pts[j];
        if ((yi > y) !== (yj > y)) {
          intersections.push(xi + ((y - yi) * (xj - xi)) / (yj - yi));
        }
      }
      intersections.sort((a, b) => a - b);
      for (let k = 0; k + 1 < intersections.length; k += 2) {
        const x0 = Math.max(0, Math.floor(intersections[k]));
        const x1 = Math.min(w - 1, Math.ceil(intersections[k + 1]));
        for (let x = x0; x <= x1; x++) setPixel(x, y, rgb[0], rgb[1], rgb[2]);
      }
    }
  };

  if (doodle) {
    for (const el of doodle.elements) {
      const strokeRgb = hexToRgb(el.color);
      if (el.kind === 'line') {
        drawSegment(el.x1, el.y1, el.x2, el.y2, el.width, strokeRgb);
      } else if (el.kind === 'circle') {
        if (el.fill) fillDisk(el.cx, el.cy, el.r, hexToRgb(el.fill));
        strokeEllipse(el.cx, el.cy, el.r, el.r, el.width, strokeRgb);
      } else if (el.kind === 'ellipse') {
        if (el.fill) fillEllipse(el.cx, el.cy, el.rx, el.ry, hexToRgb(el.fill));
        strokeEllipse(el.cx, el.cy, el.rx, el.ry, el.width, strokeRgb);
      } else if (el.kind === 'rect') {
        if (el.fill) fillRect(el.x, el.y, el.w, el.h, hexToRgb(el.fill));
        drawSegment(el.x, el.y, el.x + el.w, el.y, el.width, strokeRgb);
        drawSegment(el.x + el.w, el.y, el.x + el.w, el.y + el.h, el.width, strokeRgb);
        drawSegment(el.x + el.w, el.y + el.h, el.x, el.y + el.h, el.width, strokeRgb);
        drawSegment(el.x, el.y + el.h, el.x, el.y, el.width, strokeRgb);
      } else if (el.kind === 'polyline') {
        if (el.closed && el.fill) fillPoly(el.points, hexToRgb(el.fill));
        for (let i = 0; i + 1 < el.points.length; i++) {
          drawSegment(el.points[i][0], el.points[i][1], el.points[i + 1][0], el.points[i + 1][1], el.width, strokeRgb);
        }
        if (el.closed && el.points.length > 2) {
          drawSegment(
            el.points[el.points.length - 1][0],
            el.points[el.points.length - 1][1],
            el.points[0][0],
            el.points[0][1],
            el.width,
            strokeRgb
          );
        }
      }
    }
  } else {
    // Fallback smiley
    fillDisk(512, 384, 150, [244, 199, 91]);
    strokeEllipse(512, 384, 150, 150, 12, [23, 40, 58]);
  }

  // Build scanline-filtered raw buffer (filter 0)
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = 0;
    pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const png = Buffer.concat([
    PNG_SIGNATURE,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
  recoveryCache.set(doodleId, png);
  return png;
}
