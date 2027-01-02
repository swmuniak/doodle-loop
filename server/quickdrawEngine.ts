import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import ort, { type InferenceSession, type Tensor } from 'onnxruntime-node';
import sharp from 'sharp';
import { planSceneComposition, type SceneLayout, type SceneBox } from './sceneComposition.js';
import { recognizeScene } from './sceneRecognition.js';
import { recognizeColorScene } from './colorRecognition.js';
import { drawingCategories, buildSpatialArtwork, type ArtShape } from './spatialArtwork.js';
import { iconForCategory, unknownPromptIcon } from './botIcons.js';
import { warmupClip, clipHealth, shouldTryClip, recognizeWithClip } from './clipRecognition.js';
import { ARTBOARD_HEIGHT, ARTBOARD_WIDTH } from '../shared/constants.js';
import {
  BORING_QUICKDRAW_CATEGORIES,
  formatQuickDrawLabel,
  FUN_QUICKDRAW_CATEGORIES,
} from '../shared/quickdrawCatalog.js';

export type QuickDrawStroke = [number[], number[]];
export type QuickDrawDrawing = QuickDrawStroke[];

const ASSETS_DIR = path.resolve(process.cwd(), 'assets', 'quickdraw');
const MODEL_PATH = path.join(ASSETS_DIR, 'quickdraw-deit-tiny.onnx');
const LABELS_PATH = path.join(ASSETS_DIR, 'labels.json');
const BANK_PATH = path.join(ASSETS_DIR, 'bank.json.gz');

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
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
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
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

const MARKER_INK_PALETTE = ['#17283A', '#3668B8', '#2E7D46', '#D64C40', '#8D5524', '#7C3AED'];

let labelsCache: string[] | null = null;
let bankCache: Record<string, QuickDrawDrawing[]> | null = null;
let sessionCache: InferenceSession | null = null;
let sessionPromise: Promise<InferenceSession | null> | null = null;

function ensureLabelsAndBank(): { labels: string[]; bank: Record<string, QuickDrawDrawing[]> } {
  if (!labelsCache) {
    labelsCache = JSON.parse(fs.readFileSync(LABELS_PATH, 'utf8')) as string[];
  }
  if (!bankCache) {
    const gz = fs.readFileSync(BANK_PATH);
    bankCache = JSON.parse(zlib.gunzipSync(gz).toString('utf8')) as Record<string, QuickDrawDrawing[]>;
  }
  return { labels: labelsCache, bank: bankCache };
}

async function getSession(): Promise<InferenceSession | null> {
  if (sessionCache) return sessionCache;
  if (!sessionPromise) {
    sessionPromise = ort.InferenceSession.create(MODEL_PATH, {
      executionProviders: ['cpu'],
      graphOptimizationLevel: 'all',
      intraOpNumThreads: 2,
      interOpNumThreads: 1,
      executionMode: 'sequential',
    })
      .then((sess) => {
        sessionCache = sess;
        return sess;
      })
      .catch((err) => {
        console.error('Quick, Draw! ONNX session failed to load:', err);
        sessionPromise = null;
        return null;
      });
  }
  return sessionPromise;
}

export function warmupQuickDrawEngine(): void {
  try {
    const {labels}=ensureLabelsAndBank();
    warmupClip(labels);
  } catch (err) {
    console.warn('Quick, Draw! bank/labels not ready yet:', err);
    return;
  }
  void getSession();
}

export function getQuickDrawEngineHealth(): { modelLoaded: boolean; bankCategories: number; bankSketches: number; recognitionMode: 'legacy' | 'scene'; clipEnabled:boolean; clipReady:boolean; clipUnavailable:boolean } {
  return {
    ...clipHealth(),
    modelLoaded: Boolean(sessionCache),
    bankCategories: bankCache ? Object.keys(bankCache).length : 0,
    bankSketches: bankCache ? Object.values(bankCache).reduce((sum,drawings)=>sum+drawings.length,0) : 0,
    recognitionMode: process.env.DOODLE_LEGACY_RECOGNITION === '1' ? 'legacy' : 'scene',
  };
}

function bboxSpan(drawing: QuickDrawDrawing): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  w: number;
  h: number;
} {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const stroke of drawing) {
    const xs = stroke[0];
    const ys = stroke[1];
    for (let i = 0; i < xs.length; i++) {
      if (xs[i] < minX) minX = xs[i];
      if (xs[i] > maxX) maxX = xs[i];
      if (ys[i] < minY) minY = ys[i];
      if (ys[i] > maxY) maxY = ys[i];
    }
  }
  return { minX, maxX, minY, maxY, w: maxX - minX, h: maxY - minY };
}

function sampleQuadraticBezier(
  pts: Array<[number, number]>,
  out: Array<[number, number]>
): void {
  if (pts.length === 0) return;
  if (pts.length === 1) {
    out.push(pts[0]);
    return;
  }
  if (pts.length === 2) {
    out.push(pts[0], pts[1]);
    return;
  }
  out.push(pts[0]);
  for (let i = 1; i < pts.length - 1; i++) {
    const p0x = i === 1 ? pts[0][0] : (pts[i - 1][0] + pts[i][0]) / 2;
    const p0y = i === 1 ? pts[0][1] : (pts[i - 1][1] + pts[i][1]) / 2;
    const cx = pts[i][0];
    const cy = pts[i][1];
    const p2x = i === pts.length - 2 ? pts[i + 1][0] : (pts[i][0] + pts[i + 1][0]) / 2;
    const p2y = i === pts.length - 2 ? pts[i + 1][1] : (pts[i][1] + pts[i + 1][1]) / 2;
    const segLen = Math.hypot(cx - p0x, cy - p0y) + Math.hypot(p2x - cx, p2y - cy);
    const steps = Math.max(2, Math.min(18, Math.ceil(segLen / 5)));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const mt = 1 - t;
      out.push([
        mt * mt * p0x + 2 * mt * t * cx + t * t * p2x,
        mt * mt * p0y + 2 * mt * t * cy + t * t * p2y,
      ]);
    }
  }
}

export function renderQuickDrawPngBuffer(
  sketches: QuickDrawDrawing[],
  rng: () => number = Math.random,
  layout?: SceneLayout | null,
  artwork?: ArtShape[]
): Buffer {
  const w = ARTBOARD_WIDTH;
  const h = ARTBOARD_HEIGHT;
  const stride = w * 3;
  const pixels = Buffer.alloc(stride * h, 255); // solid white sketchbook paper

  // Anti-aliased alpha-blended circular brush dab
  const plotDiskAA = (cx: number, cy: number, radius: number, rgb: [number, number, number]) => {
    const minY = Math.max(0, Math.floor(cy - radius - 1));
    const maxY = Math.min(h - 1, Math.ceil(cy + radius + 1));
    const minX = Math.max(0, Math.floor(cx - radius - 1));
    const maxX = Math.min(w - 1, Math.ceil(cx + radius + 1));
    for (let y = minY; y <= maxY; y++) {
      const dy = y - cy;
      for (let x = minX; x <= maxX; x++) {
        const dx = x - cx;
        const dist = Math.hypot(dx, dy);
        if (dist >= radius + 0.8) continue;
        const cov = dist <= radius - 0.6 ? 1 : Math.max(0, (radius + 0.8 - dist) / 1.4);
        const off = y * stride + x * 3;
        // Darken only (blend onto white/existing ink cleanly without lightening overlaps)
        const nr = Math.round(rgb[0] * cov + pixels[off] * (1 - cov));
        const ng = Math.round(rgb[1] * cov + pixels[off + 1] * (1 - cov));
        const nb = Math.round(rgb[2] * cov + pixels[off + 2] * (1 - cov));
        if (nr < pixels[off]) pixels[off] = nr;
        if (ng < pixels[off + 1]) pixels[off + 1] = ng;
        if (nb < pixels[off + 2]) pixels[off + 2] = nb;
      }
    }
  };

  const drawSegment = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    strokeWidth: number,
    rgb: [number, number, number]
  ) => {
    const dist = Math.hypot(x2 - x1, y2 - y1);
    const radius = strokeWidth / 2;
    const step = Math.max(0.75, radius * 0.35);
    const steps = Math.max(1, Math.ceil(dist / step));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      plotDiskAA(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, radius, rgb);
    }
  };

  // Authored filled layers are painted in order; overwrite fill (including
  // white) occludes background strokes, then antialiased outlining.
  if(artwork){
    for(const shape of artwork){
      const points=shape.points.map(([x,y])=>[x*w/100,y*h/75] as [number,number]);
      if(shape.fill&&points.length>=3){
        const rgb=hexToRgb(shape.fill);
        const minY=Math.max(0,Math.floor(Math.min(...points.map(p=>p[1]))));
        const maxY=Math.min(h-1,Math.ceil(Math.max(...points.map(p=>p[1]))));
        for(let y=minY;y<=maxY;y++){
          const cuts:number[]=[];
          for(let j=0;j<points.length;j++){
            const a=points[j],b=points[(j+1)%points.length];
            if((a[1]>y+.5)!==(b[1]>y+.5))cuts.push(a[0]+(y+.5-a[1])*(b[0]-a[0])/(b[1]-a[1]));
          }
          cuts.sort((a,b)=>a-b);
          for(let i=0;i+1<cuts.length;i+=2)for(let x=Math.max(0,Math.ceil(cuts[i]));x<=Math.min(w-1,Math.floor(cuts[i+1]));x++){
            const off=(y*w+x)*3;pixels[off]=rgb[0];pixels[off+1]=rgb[1];pixels[off+2]=rgb[2];
          }
        }
      }
      if(shape.stroke){
        const rgb=hexToRgb(shape.stroke);
        // Unlike unfilled bank line layers, a colored foreground stroke can
        // cover a darker under-layer (e.g. the gold tube over its dark outline).
        for(let i=0;i+1<points.length;i++){
          const [x1,y1]=points[i],[x2,y2]=points[i+1];
          const r=shape.width*w/200,steps=Math.max(1,Math.ceil(Math.hypot(x2-x1,y2-y1)/Math.max(.75,r*.35)));
          for(let j=0;j<=steps;j++){
            const cx=x1+(x2-x1)*j/steps,cy=y1+(y2-y1)*j/steps;
            for(let y=Math.max(0,Math.floor(cy-r-1));y<=Math.min(h-1,Math.ceil(cy+r+1));y++)
              for(let x=Math.max(0,Math.floor(cx-r-1));x<=Math.min(w-1,Math.ceil(cx+r+1));x++){
                const alpha=Math.max(0,Math.min(1,(r+.5-Math.hypot(x-cx,y-cy))));
                const off=(y*w+x)*3;
                for(let c=0;c<3;c++)pixels[off+c]=Math.round(rgb[c]*alpha+pixels[off+c]*(1-alpha));
              }
          }
        }
      }
    }
  }
  const list = artwork?[]:sketches.slice(0, 3);
  const count = list.length;

  let boxes: SceneBox[];
  if (count === 1) {
    boxes = [{ x: 112, y: 84, w: 800, h: 600, sw: 10.5 }];
  } else if (count === 2) {
    // 88px clean white gap between boxes so both humans and 2-object split detector read them clearly
    boxes = [
      { x: 48, y: 120, w: 444, h: 528, sw: 9.5 },
      { x: 532, y: 120, w: 444, h: 528, sw: 9.5 },
    ];
  } else {
    boxes = [
      { x: 36, y: 168, w: 296, h: 432, sw: 8.5 },
      { x: 364, y: 168, w: 296, h: 432, sw: 8.5 },
      { x: 692, y: 168, w: 296, h: 432, sw: 8.5 },
    ];
  }

  if (layout?.boxes.length === count) boxes = layout.boxes;

  // Pick distinct colors per scene element (first is always crisp sketchbook navy ink)
  const altColors = MARKER_INK_PALETTE.slice(1);
  const colorChoices: string[] = ['#17283A'];
  if (count > 1) {
    const startIdx = Math.floor(rng() * altColors.length);
    for (let i = 1; i < count; i++) {
      colorChoices.push(altColors[(startIdx + i * 2) % altColors.length]);
    }
  }

  const order = layout?.boxes.length === count ? layout.paintOrder : list.map((_,i)=>i);
  for (const idx of order) {
    const drawing = list[idx];
    const box = boxes[idx];
    const rgb = hexToRgb(colorChoices[idx] ?? '#17283A');
    const b = bboxSpan(drawing);
    if (!Number.isFinite(b.minX)) continue;
    const pad = count === 1 ? 24 : 18;
    const spanW = Math.max(1, b.w);
    const spanH = Math.max(1, b.h);
    const scale = Math.min((box.w - pad * 2) / spanW, (box.h - pad * 2) / spanH);
    const freeX = box.w - spanW * scale, freeY = box.h - spanH * scale;
    const offX = box.x + (box.halign === 'left' ? pad : box.halign === 'right' ? freeX-pad : freeX/2) - b.minX * scale;
    const offY = box.y + (box.valign === 'top' ? pad : box.valign === 'bottom' ? freeY-pad : freeY/2) - b.minY * scale;

    for (const stroke of drawing) {
      const xs = stroke[0];
      const ys = stroke[1];
      if (!xs || xs.length === 0) continue;
      const mapped: Array<[number, number]> = [];
      for (let i = 0; i < xs.length; i++) {
        mapped.push([xs[i] * scale + offX, ys[i] * scale + offY]);
      }
      const smoothed: Array<[number, number]> = [];
      sampleQuadraticBezier(mapped, smoothed);
      if (smoothed.length === 1) {
        plotDiskAA(smoothed[0][0], smoothed[0][1], box.sw / 2, rgb);
        continue;
      }
      for (let i = 0; i + 1 < smoothed.length; i++) {
        drawSegment(smoothed[i][0], smoothed[i][1], smoothed[i + 1][0], smoothed[i + 1][1], box.sw, rgb);
      }
    }
  }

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

  return Buffer.concat([
    PNG_SIGNATURE,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

// --- Preprocessing & ONNX Classification ---

const WORK_W = 256;
const WORK_H = 192;

interface InkBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  inkPixels: number;
}

function measureInkBox(ink: Uint8Array, xStart: number, xEnd: number): InkBox {
  let minX = WORK_W;
  let maxX = -1;
  let minY = WORK_H;
  let maxY = -1;
  let inkPixels = 0;
  for (let y = 0; y < WORK_H; y++) {
    const row = y * WORK_W;
    for (let x = xStart; x <= xEnd; x++) {
      if (ink[row + x] > 0) {
        inkPixels++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return { minX, maxX, minY, maxY, inkPixels };
}

function detectTwoObjectSplit(ink: Uint8Array, full: InkBox): { left: InkBox; right: InkBox } | null {
  const bw = full.maxX - full.minX + 1;
  if (bw < 64) return null;

  const colInk = new Int32Array(WORK_W);
  for (let y = full.minY; y <= full.maxY; y++) {
    const row = y * WORK_W;
    for (let x = full.minX; x <= full.maxX; x++) {
      if (ink[row + x] > 0) colInk[x]++;
    }
  }

  const scanStart = Math.floor(full.minX + bw * 0.22);
  const scanEnd = Math.ceil(full.minX + bw * 0.78);
  const minGap = Math.max(6, Math.round(bw * 0.05));

  let bestGapStart = -1;
  let bestGapEnd = -1;
  let curStart = -1;

  for (let x = scanStart; x <= scanEnd; x++) {
    if (colInk[x] <= 1) {
      if (curStart < 0) curStart = x;
    } else if (curStart >= 0) {
      if (x - curStart > bestGapEnd - bestGapStart) {
        bestGapStart = curStart;
        bestGapEnd = x - 1;
      }
      curStart = -1;
    }
  }
  if (curStart >= 0 && scanEnd + 1 - curStart > bestGapEnd - bestGapStart) {
    bestGapStart = curStart;
    bestGapEnd = scanEnd;
  }

  if (bestGapStart < 0 || bestGapEnd - bestGapStart + 1 < minGap) {
    return null;
  }

  const left = measureInkBox(ink, full.minX, bestGapStart);
  const right = measureInkBox(ink, bestGapEnd, full.maxX);
  const minInk = Math.max(12, full.inkPixels * 0.15);
  if (left.inkPixels < minInk || right.inkPixels < minInk) return null;
  if (Math.max(left.maxX - left.minX, left.maxY - left.minY) < 16) return null;
  if (Math.max(right.maxX - right.minX, right.maxY - right.minY) < 16) return null;
  return { left, right };
}

async function inkCropToTensor(ink: Uint8Array, box: InkBox): Promise<Tensor> {
  const cw = Math.max(1, box.maxX - box.minX + 1);
  const ch = Math.max(1, box.maxY - box.minY + 1);
  const maxSide = Math.max(cw, ch);
  const pad = Math.max(4, Math.round(maxSide * 0.08));
  const side = maxSide + pad * 2;
  const square = Buffer.alloc(side * side, 0);
  const offX = Math.floor((side - cw) / 2);
  const offY = Math.floor((side - ch) / 2);

  for (let y = 0; y < ch; y++) {
    const srcOff = (box.minY + y) * WORK_W + box.minX;
    const dstOff = (offY + y) * side + offX;
    for (let x = 0; x < cw; x++) {
      square[dstOff + x] = ink[srcOff + x];
    }
  }

  // Normalize onto a fixed 128x128 square first so stroke thickness matches Quick, Draw!'s
  // 28x28 bitmap training distribution for both thin phone pencils and bot vector sketches.
  const MID = 128;
  const { data: midData, info: midInfo } = await sharp(square, {
    raw: { width: side, height: side, channels: 1 },
  })
    .resize(MID, MID, { kernel: 'lanczos3' })
    .toColorspace('b-w')
    .raw()
    .toBuffer({ resolveWithObject: true });

  const midCh = midInfo.channels || 1;
  const bin = new Uint8Array(MID * MID);
  let litCount = 0;
  for (let i = 0; i < MID * MID; i++) {
    if (midData[i * midCh] >= 40) {
      bin[i] = 255;
      litCount++;
    }
  }

  let normalized = bin;
  if (litCount / (MID * MID) < 0.24) {
    const dil = new Uint8Array(MID * MID);
    for (let y = 0; y < MID; y++) {
      const row = y * MID;
      for (let x = 0; x < MID; x++) {
        if (
          bin[row + x] > 0 ||
          (y > 0 && bin[row - MID + x] > 0) ||
          (y + 1 < MID && bin[row + MID + x] > 0) ||
          (x > 0 && bin[row + x - 1] > 0) ||
          (x + 1 < MID && bin[row + x + 1] > 0)
        ) {
          dil[row + x] = 255;
        }
      }
    }
    normalized = dil;
  }

  const { data: resized, info } = await sharp(
    Buffer.from(normalized.buffer, normalized.byteOffset, normalized.byteLength),
    { raw: { width: MID, height: MID, channels: 1 } }
  )
    .resize(28, 28, { kernel: 'lanczos3' })
    .toColorspace('b-w')
    .raw()
    .toBuffer({ resolveWithObject: true });

  const chStride = info.channels || 1;
  const data = new Float32Array(28 * 28);
  for (let i = 0; i < 28 * 28; i++) {
    data[i] = (resized[i * chStride] / 255 - 0.5) / 0.5;
  }
  return new ort.Tensor('float32', data, [1, 1, 28, 28]);
}

function softmaxAndRankNonBoring(
  logits: Float32Array,
  labels: string[], includeBoring = false
): Array<{ label: string; prob: number; idx: number }> {
  let maxLogit = -Infinity;
  for (let i = 0; i < logits.length; i++) {
    if (logits[i] > maxLogit) maxLogit = logits[i];
  }
  let sum = 0;
  const probs = new Float32Array(logits.length);
  for (let i = 0; i < logits.length; i++) {
    const e = Math.exp(logits[i] - maxLogit);
    probs[i] = e;
    sum += e;
  }
  const ranked: Array<{ label: string; prob: number; idx: number }> = [];
  for (let i = 0; i < logits.length; i++) {
    const label = labels[i];
    if (!label || (!includeBoring && BORING_QUICKDRAW_CATEGORIES.has(label))) continue;
    ranked.push({ label, prob: probs[i] / sum, idx: i });
  }
  ranked.sort((a, b) => b.prob - a.prob);
  return ranked;
}

export interface ClassifyResult {
  text: string;
  categories: string[];
  confidence: number;
  isCombo: boolean;
}

async function runModelOnCrop(
  sess: InferenceSession,
  labels: string[],
  ink: Uint8Array,
  box: InkBox, includeBoring = false
): Promise<Array<{ label: string; prob: number; idx: number }>> {
  const tensor = await inkCropToTensor(ink, box);
  const out = await sess.run({ [sess.inputNames[0]]: tensor });
  const logits = out[sess.outputNames[0]].data as Float32Array;
  return softmaxAndRankNonBoring(logits, labels, includeBoring);
}

function randomFunCategory(rng: () => number = Math.random): string {
  return FUN_QUICKDRAW_CATEGORIES[Math.floor(rng() * FUN_QUICKDRAW_CATEGORIES.length)] ?? 'cat';
}

export function fallbackGuessFromRanking(
  ranking: ReadonlyArray<{label:string;prob:number}>, rng:()=>number = Math.random
): ClassifyResult {
  const best=ranking.find(item => !BORING_QUICKDRAW_CATEGORIES.has(item.label) && Number.isFinite(item.prob));
  if(best) return {text:formatQuickDrawLabel(best.label),categories:[best.label],confidence:Math.max(0,Math.min(1,best.prob)),isCombo:false};
  const fallback=randomFunCategory(rng);
  return {text:formatQuickDrawLabel(fallback),categories:[fallback],confidence:0,isCombo:false};
}

export async function classifyDrawingBuffer(
  imageBytes: Buffer,
  rng: () => number = Math.random
): Promise<ClassifyResult> {
  const { labels } = ensureLabelsAndBank();
  const sess = await getSession();
  if (!sess) return fallbackGuessFromRanking([], rng);

  const { data } = await sharp(imageBytes)
    .toColorspace('srgb')
    .ensureAlpha()
    .resize(WORK_W, WORK_H, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const ink = new Uint8Array(WORK_W * WORK_H);
  for (let i = 0; i < WORK_W * WORK_H; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const a = data[i * 4 + 3];
    if (a < 20) {
      ink[i] = 0;
      continue;
    }
    const minC = Math.min(r, g, b);
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    const rawInk = Math.min(255, Math.round(Math.max(255 - minC, 255 - luma) * 1.15));
    ink[i] = rawInk < 16 ? 0 : rawInk;
  }

  const fullBox = measureInkBox(ink, 0, WORK_W - 1);
  if (fullBox.inkPixels < 12) {
    if (process.env.DOODLE_LEGACY_RECOGNITION !== '1') {
      return { text: 'Blank page', categories: [], confidence: 0, isCombo: false };
    }
    return fallbackGuessFromRanking([], rng);
  }

  const legacy = process.env.DOODLE_LEGACY_RECOGNITION === '1';
  const fullRanked = await runModelOnCrop(sess, labels, ink, fullBox, !legacy);
  if (process.env.DOODLE_LEGACY_RECOGNITION !== '1') {
    const result = await recognizeScene(
      ink, WORK_W, WORK_H, fullBox, fullRanked,
      (box) => runModelOnCrop(sess, labels, ink, box, true),
      { formatLabel: formatQuickDrawLabel, acceptLabel: (label) => !BORING_QUICKDRAW_CATEGORIES.has(label), maxModelCalls: 8, budgetMs: 1200 }
    );
    // Games need a guess, even if the model has low confidence. Scene
    // evidence still decides whether to include multiple labels; otherwise
    // use the best plausible object without passing uncertainty to the next artist.
    const previous = result ?? fallbackGuessFromRanking(fullRanked, rng);
    const colored = process.env.DOODLE_COLOR_RECOGNITION === '0' ? previous : await recognizeColorScene(data, ink, WORK_W, WORK_H, fullBox, previous,
      (mask, box) => runModelOnCrop(sess, labels, mask, box, true),
      (label) => !BORING_QUICKDRAW_CATEGORIES.has(label), formatQuickDrawLabel) ?? previous;
    return process.env.DOODLE_CLIP_ENABLED==='1' && shouldTryClip(data,ink,WORK_W,WORK_H,colored) ? recognizeWithClip(imageBytes,labels,colored) : colored;
  }
  const topFull = fullRanked[0];

  const split = detectTwoObjectSplit(ink, fullBox);
  if (split) {
    const [leftRanked, rightRanked] = await Promise.all([
      runModelOnCrop(sess, labels, ink, split.left),
      runModelOnCrop(sess, labels, ink, split.right),
    ]);
    const topL = leftRanked[0];
    const topR = rightRanked[0];
    if (
      topL &&
      topR &&
      topL.label !== topR.label &&
      topL.prob >= 0.24 &&
      topR.prob >= 0.24 &&
      (topL.prob + topR.prob) / 2 >= (topFull?.prob ?? 0) * 0.85
    ) {
      return {
        text: `${formatQuickDrawLabel(topL.label)} and ${topR.label}`,
        categories: [topL.label, topR.label],
        confidence: (topL.prob + topR.prob) / 2,
        isCombo: true,
      };
    }
  }

  if (!topFull) {
    const fallback = randomFunCategory(rng);
    return { text: formatQuickDrawLabel(fallback), categories: [fallback], confidence: 0, isCombo: false };
  }

  return {
    text: formatQuickDrawLabel(topFull.label),
    categories: [topFull.label],
    confidence: topFull.prob,
    isCombo: false,
  };
}

// --- Offline curated sketch bank ---

export function pickBundledQuickDrawSketch(
  category: string,
  rng: () => number = Math.random
): QuickDrawDrawing {
  const { bank } = ensureLabelsAndBank();
  const list = bank[category];
  if (list && list.length > 0) {
    // Four original locally model-ranked examples are retained at the
    // front of each expanded category. Prefer them modestly while still
    // giving the 30 new, diverse, source-recognized examples most draws.
    const curated = list.length > 4 ? 4 : 0;
    const total = list.length + curated * 2;
    let pick = Math.max(0, Math.min(total - 1, Math.floor(rng() * total)));
    if (pick < curated * 3) return list[Math.floor(pick / 3)];
    pick -= curated * 3;
    return list[curated + pick];
  }
  throw new Error('Quick Draw bank is missing category: ' + category);
}

export async function pickQuickDrawSketch(
  category: string,
  rng: () => number = Math.random
): Promise<QuickDrawDrawing> {
  return pickBundledQuickDrawSketch(category, rng);
}

export async function generateBotDrawingForText(
  promptText: string,
  rng: () => number = Math.random
): Promise<{ png: Buffer; categories: string[] }> {
  return generateBotDrawingSyncFromBank(promptText,rng);
}

export function generateBotDrawingSyncFromBank(
  promptText: string,
  rng: () => number = Math.random
): { png: Buffer; categories: string[] } {
  const categories = drawingCategories(promptText);
  // An honest visual shrug is preferable to a confidently unrelated random object.
  if (!categories.length) return { png: renderQuickDrawPngBuffer([unknownPromptIcon()],rng), categories:[] };
  const getSketch=(cat:string)=>iconForCategory(cat) ?? pickBundledQuickDrawSketch(cat,rng);
  const artwork=buildSpatialArtwork(promptText,categories,getSketch);
  if(artwork)return {png:renderQuickDrawPngBuffer([],rng,undefined,artwork),categories};
  const sketches = categories.map(getSketch);
  const png = renderQuickDrawPngBuffer(sketches, rng, planSceneComposition(promptText, categories));
  return { png, categories };
}

export async function generateBotGuessForImage(
  imageBytes: Buffer,
  rng: () => number = Math.random
): Promise<ClassifyResult> {
  return classifyDrawingBuffer(imageBytes, rng);
}
