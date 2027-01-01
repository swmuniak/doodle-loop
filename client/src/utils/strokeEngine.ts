import { ARTBOARD_HEIGHT, ARTBOARD_WIDTH, MAX_POINTS_PER_STROKE } from '@shared/constants';
import type { DrawingOp, ShapeOp, StrokeOp, StrokePoint } from '@shared/types';
import { floodFillImageData } from './floodFill';

export interface ViewTransform {
  scale: number; // 1..4
  tx: number; // CSS px translation
  ty: number;
}

export function clampViewTransform(
  t: ViewTransform,
  viewW: number,
  viewH: number
): ViewTransform {
  const scale = Math.max(1, Math.min(4, t.scale));
  if (scale <= 1.001) {
    return { scale: 1, tx: 0, ty: 0 };
  }
  const maxTx = ((scale - 1) * viewW) / 2;
  const maxTy = ((scale - 1) * viewH) / 2;
  return {
    scale,
    tx: Math.max(-maxTx, Math.min(maxTx, t.tx)),
    ty: Math.max(-maxTy, Math.min(maxTy, t.ty)),
  };
}

/**
 * Converts client viewport coordinates (e.g., pointer.clientX/Y) into logical 1024x768 artboard coordinates,
 * accurately inverting the active view-only zoom & pan transform.
 */
export function clientToArtboard(
  clientX: number,
  clientY: number,
  rect: { left: number; top: number; width: number; height: number },
  transform: ViewTransform
): { x: number; y: number } {
  const cx = rect.width / 2;
  const cy = rect.height / 2;
  const localX = clientX - rect.left;
  const localY = clientY - rect.top;
  const unpannedX = (localX - cx - transform.tx) / transform.scale + cx;
  const unpannedY = (localY - cy - transform.ty) / transform.scale + cy;
  const x = (unpannedX / Math.max(1, rect.width)) * ARTBOARD_WIDTH;
  const y = (unpannedY / Math.max(1, rect.height)) * ARTBOARD_HEIGHT;
  return {
    x: Math.max(0, Math.min(ARTBOARD_WIDTH, x)),
    y: Math.max(0, Math.min(ARTBOARD_HEIGHT, y)),
  };
}

export function simplifyPoints(points: StrokePoint[], minDist = 1.25): StrokePoint[] {
  if (points.length <= 2) return points;
  const kept: StrokePoint[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const prev = kept[kept.length - 1];
    const cur = points[i];
    if (Math.hypot(cur.x - prev.x, cur.y - prev.y) >= minDist) {
      kept.push(cur);
    }
  }
  kept.push(points[points.length - 1]);
  if (kept.length <= MAX_POINTS_PER_STROKE) return kept;
  // Uniform downsample if exceeding cap
  const stride = kept.length / MAX_POINTS_PER_STROKE;
  const out: StrokePoint[] = [];
  for (let i = 0; i < MAX_POINTS_PER_STROKE - 1; i++) {
    out.push(kept[Math.floor(i * stride)]);
  }
  out.push(kept[kept.length - 1]);
  return out;
}

export function renderStrokeOp(ctx: CanvasRenderingContext2D, op: StrokeOp): void {
  if (op.points.length === 0) return;
  ctx.save();
  const isEraser = op.tool === 'eraser';
  const isHighlighter = op.tool === 'highlighter';

  ctx.strokeStyle = isEraser ? '#FFFFFF' : op.color;
  ctx.fillStyle = isEraser ? '#FFFFFF' : op.color;
  ctx.globalAlpha = isEraser ? 1 : isHighlighter ? Math.min(0.45, op.opacity * 0.65) : op.opacity;
  ctx.lineCap = isHighlighter ? 'butt' : 'round';
  ctx.lineJoin = 'round';
  const effectiveWidth =
    op.tool === 'marker' ? op.width * 1.35 : isHighlighter ? Math.max(10, op.width * 1.8) : op.width;

  if (op.points.length === 1) {
    const pt = op.points[0];
    const r = Math.max(0.8, (effectiveWidth * (0.55 + pt.p * 0.65)) / 2);
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  // Smooth quadratic interpolation between midpoints
  if (op.tool === 'pencil') {
    for (let i = 0; i < op.points.length - 1; i++) {
      const p0 = op.points[i];
      const p1 = op.points[i + 1];
      ctx.lineWidth = Math.max(1, effectiveWidth * (0.55 + ((p0.p + p1.p) / 2) * 0.7));
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
  } else {
    ctx.lineWidth = effectiveWidth;
    ctx.beginPath();
    ctx.moveTo(op.points[0].x, op.points[0].y);
    for (let i = 1; i < op.points.length - 1; i++) {
      const midX = (op.points[i].x + op.points[i + 1].x) / 2;
      const midY = (op.points[i].y + op.points[i + 1].y) / 2;
      ctx.quadraticCurveTo(op.points[i].x, op.points[i].y, midX, midY);
    }
    const last = op.points[op.points.length - 1];
    ctx.lineTo(last.x, last.y);
    ctx.stroke();
  }

  ctx.restore();
}

export function renderShapeOp(ctx: CanvasRenderingContext2D, op: ShapeOp): void {
  ctx.save();
  ctx.strokeStyle = op.color;
  ctx.fillStyle = op.color;
  ctx.globalAlpha = op.opacity;
  ctx.lineWidth = op.width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const left = Math.min(op.x1, op.x2);
  const top = Math.min(op.y1, op.y2);
  const w = Math.abs(op.x2 - op.x1);
  const h = Math.abs(op.y2 - op.y1);

  ctx.beginPath();
  if (op.tool === 'line') {
    ctx.moveTo(op.x1, op.y1);
    ctx.lineTo(op.x2, op.y2);
    ctx.stroke();
  } else if (op.tool === 'rect') {
    if (op.filled) ctx.fillRect(left, top, w, h);
    ctx.strokeRect(left, top, w, h);
  } else if (op.tool === 'ellipse') {
    ctx.ellipse(left + w / 2, top + h / 2, Math.max(0.5, w / 2), Math.max(0.5, h / 2), 0, 0, Math.PI * 2);
    if (op.filled) ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

export function clearArtboardWhite(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, ARTBOARD_WIDTH, ARTBOARD_HEIGHT);
  ctx.restore();
}

export function applyDrawingOp(ctx: CanvasRenderingContext2D, op: DrawingOp): void {
  if (op.kind === 'clear') {
    clearArtboardWhite(ctx);
  } else if (op.kind === 'stroke') {
    renderStrokeOp(ctx, op);
  } else if (op.kind === 'shape') {
    renderShapeOp(ctx, op);
  } else if (op.kind === 'fill') {
    const imgData = ctx.getImageData(0, 0, ARTBOARD_WIDTH, ARTBOARD_HEIGHT);
    const res = floodFillImageData(imgData, op.x, op.y, op.color, op.tolerance);
    if (res.changedPixels > 0) {
      ctx.putImageData(imgData, 0, 0);
    }
  }
}

export function replayAllOps(ctx: CanvasRenderingContext2D, ops: readonly DrawingOp[]): void {
  clearArtboardWhite(ctx);
  let start = 0;
  for (let i = ops.length - 1; i >= 0; i--) {
    if (ops[i].kind === 'clear') {
      start = i + 1;
      break;
    }
  }
  for (let i = start; i < ops.length; i++) {
    applyDrawingOp(ctx, ops[i]);
  }
}

export function opsHaveVisibleInk(ops: readonly DrawingOp[]): boolean {
  let start = 0;
  for (let i = ops.length - 1; i >= 0; i--) {
    if (ops[i].kind === 'clear') {
      start = i + 1;
      break;
    }
  }
  for (let i = start; i < ops.length; i++) {
    const op = ops[i];
    if (op.kind === 'stroke' && op.tool !== 'eraser') return true;
    if (op.kind === 'shape' || op.kind === 'fill') return true;
  }
  return false;
}
