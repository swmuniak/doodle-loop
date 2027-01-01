import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import ort from 'onnxruntime-node';
import sharp from 'sharp';

const ROOT = process.cwd();
const ASSETS_DIR = path.join(ROOT, 'assets', 'quickdraw');
const LABELS_PATH = path.join(ASSETS_DIR, 'labels.json');
const MODEL_PATH = path.join(ASSETS_DIR, 'quickdraw-deit-tiny.onnx');
const OUT_PATH = path.join(ASSETS_DIR, 'bank.json.gz');

const labels = JSON.parse(fs.readFileSync(LABELS_PATH, 'utf8'));
if (!Array.isArray(labels) || labels.length !== 345) {
  throw new Error(`Expected 345 labels, got ${labels?.length}`);
}

function bboxSpan(drawing) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const stroke of drawing) {
    const xs = stroke[0];
    const ys = stroke[1];
    for (let i = 0; i < xs.length; i++) {
      const x = xs[i];
      const y = ys[i];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  return { minX, maxX, minY, maxY, w: maxX - minX, h: maxY - minY };
}

function renderStrokesToInk256(drawing) {
  const w = 128;
  const h = 128;
  const pad = 12;
  const b = bboxSpan(drawing);
  const spanW = Math.max(1, b.w);
  const spanH = Math.max(1, b.h);
  const scale = Math.min((w - pad * 2) / spanW, (h - pad * 2) / spanH);
  const offX = (w - spanW * scale) / 2 - b.minX * scale;
  const offY = (h - spanH * scale) / 2 - b.minY * scale;

  const buf = new Uint8Array(w * h);
  const plotDisk = (cx, cy, r) => {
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
          buf[y * w + x] = 255;
        }
      }
    }
  };
  const drawSeg = (x1, y1, x2, y2, rad) => {
    const dist = Math.hypot(x2 - x1, y2 - y1);
    const steps = Math.max(1, Math.ceil(dist));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      plotDisk(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, rad);
    }
  };

  for (const stroke of drawing) {
    const xs = stroke[0];
    const ys = stroke[1];
    if (!xs || xs.length === 0) continue;
    if (xs.length === 1) {
      plotDisk(xs[0] * scale + offX, ys[0] * scale + offY, 2.2);
      continue;
    }
    for (let i = 0; i + 1 < xs.length; i++) {
      drawSeg(
        xs[i] * scale + offX,
        ys[i] * scale + offY,
        xs[i + 1] * scale + offX,
        ys[i + 1] * scale + offY,
        2.2
      );
    }
  }
  return { buf, width: w, height: h };
}

async function inkToTensor(inkBuf, w, h, ortRef) {
  const { data: resized, info } = await sharp(Buffer.from(inkBuf.buffer, inkBuf.byteOffset, inkBuf.byteLength), {
    raw: { width: w, height: h, channels: 1 },
  })
    .resize(28, 28, { kernel: 'lanczos3' })
    .toColorspace('b-w')
    .raw()
    .toBuffer({ resolveWithObject: true });

  const ch = info.channels || 1;
  const data = new Float32Array(28 * 28);
  for (let i = 0; i < 28 * 28; i++) {
    data[i] = (resized[i * ch] / 255 - 0.5) / 0.5;
  }
  return new ortRef.Tensor('float32', data, [1, 1, 28, 28]);
}

function softmaxTargetProb(logits, targetIdx) {
  let maxLogit = -Infinity;
  for (let i = 0; i < logits.length; i++) {
    if (logits[i] > maxLogit) maxLogit = logits[i];
  }
  let sum = 0;
  for (let i = 0; i < logits.length; i++) {
    sum += Math.exp(logits[i] - maxLogit);
  }
  const targetProb = Math.exp(logits[targetIdx] - maxLogit) / sum;
  let rank = 1;
  const tv = logits[targetIdx];
  for (let i = 0; i < logits.length; i++) {
    if (logits[i] > tv) rank++;
  }
  return { targetProb, rank };
}

function compactDrawing(drawing) {
  return drawing.map((st) => [
    st[0].map((v) => Math.max(0, Math.min(255, Math.round(v)))),
    st[1].map((v) => Math.max(0, Math.min(255, Math.round(v)))),
  ]);
}

async function fetchCandidatesForCategory(cat, retries = 2) {
  const url = `https://storage.googleapis.com/quickdraw_dataset/full/simplified/${encodeURIComponent(cat)}.ndjson`;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { Range: 'bytes=0-143359' },
        signal: AbortSignal.timeout(15000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const txt = await res.text();
      const lines = txt.split('\n').slice(0, -1);
      const strict = [];
      const relaxed = [];
      for (const line of lines) {
        if (!line.trim()) continue;
        let obj;
        try {
          obj = JSON.parse(line);
        } catch {
          continue;
        }
        if (!obj.recognized || !Array.isArray(obj.drawing)) continue;
        const strokes = obj.drawing;
        const pts = strokes.reduce((s, st) => s + (st?.[0]?.length ?? 0), 0);
        const b = bboxSpan(strokes);
        const span = Math.max(b.w, b.h);
        if (strokes.length >= 3 && strokes.length <= 16 && pts >= 25 && pts <= 190 && span >= 120) {
          strict.push(strokes);
          if (strict.length >= 12) break;
        } else if (relaxed.length < 12 && strokes.length >= 1 && strokes.length <= 20 && pts >= 10 && span >= 80) {
          relaxed.push(strokes);
        }
      }
      return strict.length >= 4 ? strict : [...strict, ...relaxed].slice(0, 12);
    } catch (err) {
      if (attempt === retries) throw err;
      await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  return [];
}

async function main() {
  const sess = await ort.InferenceSession.create(MODEL_PATH);
  const inputName = sess.inputNames[0];
  const outputName = sess.outputNames[0];
  console.log(`Loaded ONNX model (${inputName} -> ${outputName}), curating ${labels.length} categories...`);

  const bank = {};
  let top1Hits = 0;
  let totalScored = 0;
  let completed = 0;
  const failures = [];

  const concurrency = 10;
  let cursor = 0;

  async function worker() {
    while (cursor < labels.length) {
      const idx = cursor++;
      const cat = labels[idx];
      try {
        const candidates = await fetchCandidatesForCategory(cat);
        if (candidates.length === 0) {
          failures.push(`${cat}: 0 candidates`);
          continue;
        }
        const scored = [];
        for (const drawing of candidates) {
          const { buf, width, height } = renderStrokesToInk256(drawing);
          const tensor = await inkToTensor(buf, width, height, ort);
          const out = await sess.run({ [inputName]: tensor });
          const logits = out[outputName].data;
          const { targetProb, rank } = softmaxTargetProb(logits, idx);
          scored.push({ drawing, targetProb, rank });
        }
        scored.sort((a, b) => b.targetProb - a.targetProb);
        const picks = scored.slice(0, 4);
        bank[cat] = picks.map((p) => compactDrawing(p.drawing));
        if (picks[0].rank === 1) top1Hits++;
        totalScored++;
      } catch (err) {
        failures.push(`${cat}: ${err.message}`);
      }
      completed++;
      if (completed % 50 === 0 || completed === labels.length) {
        console.log(`Progress: ${completed}/${labels.length} (best-pick top-1=${top1Hits}/${totalScored}, failures=${failures.length})`);
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  if (failures.length > 0) {
    console.warn('Failures:', failures.slice(0, 20));
  }
  const counts = Object.values(bank).map((v) => v.length);
  const minCount = Math.min(...counts);
  const jsonBuf = Buffer.from(JSON.stringify(bank));
  const gzBuf = zlib.gzipSync(jsonBuf, { level: 9 });
  fs.writeFileSync(OUT_PATH, gzBuf);
  console.log(
    `Done! Saved ${OUT_PATH} | categories=${Object.keys(bank).length}/345 | minPerCat=${minCount} | raw=${(jsonBuf.length / 1024).toFixed(1)} KB | gzip=${(gzBuf.length / 1024).toFixed(1)} KB`
  );
  if (Object.keys(bank).length < 345) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
