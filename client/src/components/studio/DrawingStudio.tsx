import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ARTBOARD_HEIGHT,
  ARTBOARD_WIDTH,
  COLOR_SWATCHES,
  MAX_UNDO_STEPS,
  TARGET_IMAGE_BYTES,
  WIDTH_PRESETS,
} from '@shared/constants';
import type { DrawTool, DrawingOp, ShapeOp, StrokeOp, StrokePoint } from '@shared/types';
import { rgbToHex } from '../../utils/floodFill';
import {
  applyDrawingOp,
  clampViewTransform,
  clearArtboardWhite,
  clientToArtboard,
  opsHaveVisibleInk,
  renderShapeOp,
  renderStrokeOp,
  replayAllOps,
  simplifyPoints,
  type ViewTransform,
} from '../../utils/strokeEngine';
import { attachCanvasTouchGuards } from '../../utils/touchGuard';
import { ConfirmModal } from '../ConfirmModal';

export interface StudioExport {
  base64: string;
  mime: 'image/png' | 'image/webp';
  hasInk: boolean;
  ops: DrawingOp[];
  byteLength: number;
}

export interface DrawingStudioProps {
  promptLabel?: string;
  promptText: string;
  promptIsRecovery?: boolean;
  timerText?: string | null;
  timerUrgent?: boolean;
  timeExpired?: boolean;
  paused?: boolean;
  readOnly?: boolean;
  soloMode?: boolean;
  storageKey?: string;
  initialOps?: DrawingOp[];
  onDone?: (exported: StudioExport) => Promise<void> | void;
  doneLabel?: string;
  onSaveDraft?: (payload: { ops: DrawingOp[]; imageBase64: string; imageMime: 'image/png' | 'image/webp' }) => Promise<void>;
  onSaveToGallery?: (exported: StudioExport) => void;
  onExportRef?: React.MutableRefObject<(() => Promise<StudioExport>) | null>;
}

const TOOL_ITEMS: Array<{ id: DrawTool; label: string; glyph: string }> = [
  { id: 'pencil', label: 'Pencil', glyph: '✎' },
  { id: 'marker', label: 'Marker', glyph: '▮' },
  { id: 'highlighter', label: 'Hilite', glyph: '▰' },
  { id: 'eraser', label: 'Erase', glyph: '⌫' },
  { id: 'fill', label: 'Fill', glyph: '⬒' },
  { id: 'line', label: 'Line', glyph: '╱' },
  { id: 'rect', label: 'Box', glyph: '▭' },
  { id: 'ellipse', label: 'Oval', glyph: '◯' },
  { id: 'eyedropper', label: 'Pick', glyph: '⌖' },
];

function dataUrlToBase64(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

function estimateBase64Bytes(b64: string): number {
  return Math.floor((b64.length * 3) / 4);
}

export const DrawingStudio: React.FC<DrawingStudioProps> = ({
  promptLabel = 'Draw this:',
  promptText,
  promptIsRecovery = false,
  timerText = null,
  timerUrgent = false,
  timeExpired = false,
  paused = false,
  readOnly = false,
  soloMode = false,
  storageKey,
  initialOps,
  onDone,
  doneLabel = 'Done',
  onSaveDraft,
  onSaveToGallery,
  onExportRef,
}) => {
  const displayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const backingCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const [tool, setTool] = useState<DrawTool>('pencil');
  const prevPaintToolRef = useRef<DrawTool>('pencil');
  const [color, setColor] = useState<string>('#17283A');
  const [recentColors, setRecentColors] = useState<string[]>(['#17283A', '#D64C40', '#3668B8', '#2E7D46', '#F4C75B']);
  const [width, setWidth] = useState<number>(5);
  const [opacity, setOpacity] = useState<number>(1);
  const [shapeFilled, setShapeFilled] = useState<boolean>(false);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [expanded, setExpanded] = useState<boolean>(false);
  const [confirmClear, setConfirmClear] = useState<boolean>(false);
  const [confirmBlank, setConfirmBlank] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'unsynced'>('idle');

  const [view, setView] = useState<ViewTransform>({ scale: 1, tx: 0, ty: 0 });
  const viewRef = useRef<ViewTransform>({ scale: 1, tx: 0, ty: 0 });
  viewRef.current = view;

  // Authoritative op history for deterministic undo/redo (>= 60 steps)
  const opsRef = useRef<DrawingOp[]>([]);
  const redoRef = useRef<DrawingOp[]>([]);
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);

  // Active gesture tracking (pointer IDs, rollback on 2-finger pinch transition!)
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const drawingPointerIdRef = useRef<number | null>(null);
  const activeStrokeRef = useRef<StrokeOp | null>(null);
  const activeShapeRef = useRef<ShapeOp | null>(null);
  const pinchModeRef = useRef(false);
  const pinchBaseRef = useRef<{
    dist: number;
    mx: number;
    my: number;
    view: ViewTransform;
  } | null>(null);

  // Keyboard drawing cursor fallback
  const kbCursorRef = useRef<{ x: number; y: number; down: boolean; active: boolean }>({
    x: ARTBOARD_WIDTH / 2,
    y: ARTBOARD_HEIGHT / 2,
    down: false,
    active: false,
  });

  const draftTimerRef = useRef<number | null>(null);
  const dirtyRef = useRef(false);
  const uploadingRef = useRef(false);
  const mountedRef = useRef(true);
  const autoFinalizedRef = useRef(false);
  const submittingRef = useRef(false);
  const initializedKeyRef = useRef<string | null>(null);

  const ensureBacking = useCallback((): HTMLCanvasElement => {
    if (!backingCanvasRef.current) {
      const c = document.createElement('canvas');
      c.width = ARTBOARD_WIDTH;
      c.height = ARTBOARD_HEIGHT;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (ctx) clearArtboardWhite(ctx);
      backingCanvasRef.current = c;
    }
    return backingCanvasRef.current;
  }, []);

  const renderDisplay = useCallback(() => {
    const display = displayCanvasRef.current;
    if (!display) return;
    const ctx = display.getContext('2d');
    if (!ctx) return;
    const backing = ensureBacking();

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, display.width, display.height);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, display.width, display.height);
    ctx.drawImage(backing, 0, 0, display.width, display.height);

    // Scale logical previews to display canvas resolution
    const sx = display.width / ARTBOARD_WIDTH;
    const sy = display.height / ARTBOARD_HEIGHT;
    ctx.scale(sx, sy);

    if (activeStrokeRef.current) {
      renderStrokeOp(ctx, activeStrokeRef.current);
    }
    if (activeShapeRef.current) {
      renderShapeOp(ctx, activeShapeRef.current);
    }
    if (kbCursorRef.current.active) {
      const k = kbCursorRef.current;
      ctx.save();
      ctx.strokeStyle = '#D64C40';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(k.x, k.y, Math.max(8, width / 2 + 4), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }, [ensureBacking, width]);

  // Keep display canvas sized to logical artboard with bounded DPR
  useEffect(() => {
    const display = displayCanvasRef.current;
    if (!display) return;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.min(ARTBOARD_WIDTH, Math.max(512, Math.round(display.clientWidth * dpr)));
      const targetH = Math.round((targetW * ARTBOARD_HEIGHT) / ARTBOARD_WIDTH);
      if (display.width !== targetW || display.height !== targetH) {
        display.width = targetW;
        display.height = targetH;
      }
      renderDisplay();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(display);
    return () => ro.disconnect();
  }, [renderDisplay]);

  // Attach strict Android/iOS touch guards directly on the canvas element
  useEffect(() => {
    const canvas = displayCanvasRef.current;
    if (!canvas) return;
    return attachCanvasTouchGuards(canvas);
  }, []);

  const exportArtboard = useCallback(async (includeActive = false): Promise<StudioExport> => {
    let backing = ensureBacking();
    const ops = [...opsRef.current];
    if (includeActive && (activeStrokeRef.current || activeShapeRef.current) && !pinchModeRef.current) {
      const snapshot = document.createElement('canvas');
      snapshot.width = ARTBOARD_WIDTH;
      snapshot.height = ARTBOARD_HEIGHT;
      const ctx = snapshot.getContext('2d');
      if (ctx) {
        ctx.drawImage(backing, 0, 0);
        const active = activeStrokeRef.current
          ? { ...activeStrokeRef.current, points: simplifyPoints([...activeStrokeRef.current.points]) }
          : { ...activeShapeRef.current! };
        applyDrawingOp(ctx, active);
        ops.push(active);
        backing = snapshot;
      }
    }
    const hasInk = opsHaveVisibleInk(ops);
    let dataUrl = '';
    let mime: 'image/png' | 'image/webp' = 'image/png';
    const webpUrl = backing.toDataURL('image/webp', 0.82);
    if (webpUrl.startsWith('data:image/webp')) {
      dataUrl = webpUrl;
      mime = 'image/webp';
    } else {
      dataUrl = backing.toDataURL('image/png');
      mime = 'image/png';
    }
    const b64 = dataUrlToBase64(dataUrl);
    return {
      base64: b64,
      mime,
      hasInk,
      ops,
      byteLength: estimateBase64Bytes(b64),
    };
  }, [ensureBacking]);

  useEffect(() => {
    if (onExportRef) {
      onExportRef.current = exportArtboard;
    }
  }, [onExportRef, exportArtboard]);

  const persistLocalAndScheduleUpload = useCallback(() => {
    dirtyRef.current = true;
    if (storageKey) {
      try {
        localStorage.setItem(storageKey, JSON.stringify(opsRef.current));
      } catch {
        // Storage full — keep going in memory
      }
    }
    if (!onSaveDraft || readOnly) return;
    setSaveStatus('saving');
    // Throttle rather than debounce: continuous drawing must not postpone all
    // saves until after the timer expires. Serialize uploads to avoid an older
    // snapshot arriving after a newer one.
    if (draftTimerRef.current !== null || uploadingRef.current) return;
    const upload = async () => {
      draftTimerRef.current = null;
      if (!dirtyRef.current || submittingRef.current) return;
      uploadingRef.current = true;
      dirtyRef.current = false;
      try {
        const exp = await exportArtboard();
        await onSaveDraft({
          ops: exp.ops,
          imageBase64: exp.base64,
          imageMime: exp.mime,
        });
        if (!dirtyRef.current) setSaveStatus('saved');
      } catch {
        dirtyRef.current = true;
        setSaveStatus('unsynced');
      } finally {
        uploadingRef.current = false;
        if (mountedRef.current && dirtyRef.current && !submittingRef.current)
          draftTimerRef.current = window.setTimeout(upload, 750);
      }
    };
    draftTimerRef.current = window.setTimeout(upload, 750);
  }, [exportArtboard, onSaveDraft, readOnly, storageKey]);

  // Restore saved draft from server or localStorage once per round/step key
  useEffect(() => {
    const key = storageKey ?? 'default';
    if (initializedKeyRef.current === key) return;
    initializedKeyRef.current = key;

    let restored: DrawingOp[] = [];
    if (initialOps) restored = initialOps;
    if (storageKey) {
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw) {
          const parsed = JSON.parse(raw) as DrawingOp[];
          if (Array.isArray(parsed)) restored = parsed;
        }
      } catch {
        // Ignore corrupt local draft
      }
    }

    opsRef.current = restored;
    redoRef.current = [];
    setUndoCount(restored.length);
    setRedoCount(0);

    const backing = ensureBacking();
    const ctx = backing.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      replayAllOps(ctx, restored);
    }
    renderDisplay();
  }, [storageKey, initialOps, ensureBacking, renderDisplay]);

  // Stop background saves when this assignment is no longer mounted.
  useEffect(() => {
    mountedRef.current = true;
    submittingRef.current = false;
    return () => {
      mountedRef.current = false;
      submittingRef.current = true;
      if (draftTimerRef.current !== null) clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    };
  }, []);

  const pushColorRecent = useCallback((hex: string) => {
    const up = hex.toUpperCase();
    setColor(up);
    setRecentColors((prev) => [up, ...prev.filter((c) => c.toUpperCase() !== up)].slice(0, 6));
  }, []);

  const commitOp = useCallback(
    (op: DrawingOp) => {
      const backing = ensureBacking();
      const ctx = backing.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      applyDrawingOp(ctx, op);
      opsRef.current.push(op);
      if (opsRef.current.length > MAX_UNDO_STEPS + 40) {
        // Bake oldest ops cleanly while still keeping >= 60 undo steps available
        opsRef.current = opsRef.current.slice(-MAX_UNDO_STEPS);
      }
      redoRef.current = [];
      setUndoCount(opsRef.current.length);
      setRedoCount(0);
      renderDisplay();
      persistLocalAndScheduleUpload();
    },
    [ensureBacking, persistLocalAndScheduleUpload, renderDisplay]
  );

  const handleUndo = useCallback(() => {
    if (readOnly || paused || timeExpired || submittingRef.current || opsRef.current.length === 0) return;
    const popped = opsRef.current.pop()!;
    redoRef.current.push(popped);
    const backing = ensureBacking();
    const ctx = backing.getContext('2d', { willReadFrequently: true });
    if (ctx) replayAllOps(ctx, opsRef.current);
    setUndoCount(opsRef.current.length);
    setRedoCount(redoRef.current.length);
    renderDisplay();
    persistLocalAndScheduleUpload();
  }, [ensureBacking, paused, persistLocalAndScheduleUpload, readOnly, renderDisplay, timeExpired]);

  const handleRedo = useCallback(() => {
    if (readOnly || paused || timeExpired || submittingRef.current || redoRef.current.length === 0) return;
    const next = redoRef.current.pop()!;
    const backing = ensureBacking();
    const ctx = backing.getContext('2d', { willReadFrequently: true });
    if (ctx) applyDrawingOp(ctx, next);
    opsRef.current.push(next);
    setUndoCount(opsRef.current.length);
    setRedoCount(redoRef.current.length);
    renderDisplay();
    persistLocalAndScheduleUpload();
  }, [ensureBacking, paused, persistLocalAndScheduleUpload, readOnly, renderDisplay, timeExpired]);

  const selectTool = useCallback(
    (next: DrawTool) => {
      if (next !== 'eyedropper' && ['pencil', 'marker', 'highlighter', 'eraser'].includes(next)) {
        prevPaintToolRef.current = next;
      }
      setTool(next);
    },
    []
  );

  const getLogicalPoint = useCallback((clientX: number, clientY: number, pressure: number): StrokePoint => {
    const el = wrapRef.current ?? displayCanvasRef.current!;
    const rect = el.getBoundingClientRect();
    const pt = clientToArtboard(clientX, clientY, rect, viewRef.current);
    return {
      x: pt.x,
      y: pt.y,
      p: pressure > 0 ? Math.max(0.15, Math.min(1, pressure)) : 0.5,
    };
  }, []);

  const rollbackUncommitted = useCallback(() => {
    activeStrokeRef.current = null;
    activeShapeRef.current = null;
    drawingPointerIdRef.current = null;
    renderDisplay();
  }, [renderDisplay]);

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (readOnly || paused || timeExpired || submittingRef.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer capture error
    }

    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Transitioning to 2-finger pinch/pan? Immediately roll back any uncommitted stroke so no stray dots appear!
    if (activePointersRef.current.size >= 2) {
      if (activeStrokeRef.current || activeShapeRef.current) {
        rollbackUncommitted();
      }
      pinchModeRef.current = true;
      const [a, b] = [...activePointersRef.current.values()];
      pinchBaseRef.current = {
        dist: Math.max(12, Math.hypot(b.x - a.x, b.y - a.y)),
        mx: (a.x + b.x) / 2,
        my: (a.y + b.y) / 2,
        view: { ...viewRef.current },
      };
      return;
    }

    if (pinchModeRef.current) return;

    const pt = getLogicalPoint(e.clientX, e.clientY, e.pointerType === 'pen' ? e.pressure : 0.5);

    if (tool === 'eyedropper') {
      const backing = ensureBacking();
      const ctx = backing.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        const px = Math.max(0, Math.min(ARTBOARD_WIDTH - 1, Math.round(pt.x)));
        const py = Math.max(0, Math.min(ARTBOARD_HEIGHT - 1, Math.round(pt.y)));
        const data = ctx.getImageData(px, py, 1, 1).data;
        pushColorRecent(rgbToHex(data[0], data[1], data[2]));
      }
      setTool(prevPaintToolRef.current);
      return;
    }

    if (tool === 'fill') {
      commitOp({
        kind: 'fill',
        id: `f_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        color,
        x: Math.max(0, Math.min(ARTBOARD_WIDTH - 1, Math.round(pt.x))),
        y: Math.max(0, Math.min(ARTBOARD_HEIGHT - 1, Math.round(pt.y))),
        tolerance: 36,
      });
      return;
    }

    drawingPointerIdRef.current = e.pointerId;

    if (tool === 'line' || tool === 'rect' || tool === 'ellipse') {
      activeShapeRef.current = {
        kind: 'shape',
        id: `sh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        tool,
        color,
        width,
        opacity,
        filled: shapeFilled,
        x1: pt.x,
        y1: pt.y,
        x2: pt.x,
        y2: pt.y,
      };
      renderDisplay();
      return;
    }

    activeStrokeRef.current = {
      kind: 'stroke',
      id: `st_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool,
      color: tool === 'eraser' ? '#FFFFFF' : color,
      width,
      opacity: tool === 'eraser' ? 1 : opacity,
      points: [pt],
    };
    renderDisplay();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (timeExpired || submittingRef.current || !activePointersRef.current.has(e.pointerId)) return;
    e.preventDefault();
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pinchModeRef.current && activePointersRef.current.size >= 2 && pinchBaseRef.current) {
      const [a, b] = [...activePointersRef.current.values()];
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const wrap = wrapRef.current;
      const vw = wrap?.clientWidth ?? 360;
      const vh = wrap?.clientHeight ?? 270;
      const base = pinchBaseRef.current;
      const next = clampViewTransform(
        {
          scale: base.view.scale * (dist / base.dist),
          tx: base.view.tx + (mx - base.mx),
          ty: base.view.ty + (my - base.my),
        },
        vw,
        vh
      );
      setView(next);
      return;
    }

    if (drawingPointerIdRef.current !== e.pointerId) return;

    const native = e.nativeEvent as PointerEvent;
    const coalesced =
      typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : [native];

    if (activeStrokeRef.current) {
      for (const ev of coalesced) {
        const pt = getLogicalPoint(ev.clientX, ev.clientY, ev.pointerType === 'pen' ? ev.pressure : 0.5);
        activeStrokeRef.current.points.push(pt);
      }
      renderDisplay();
    } else if (activeShapeRef.current) {
      const pt = getLogicalPoint(e.clientX, e.clientY, 0.5);
      activeShapeRef.current.x2 = pt.x;
      activeShapeRef.current.y2 = pt.y;
      renderDisplay();
    }
  };

  const finishPointer = (e: React.PointerEvent<HTMLCanvasElement>, canceled: boolean) => {
    activePointersRef.current.delete(e.pointerId);

    if (canceled) {
      if (drawingPointerIdRef.current === e.pointerId) {
        rollbackUncommitted();
      }
      if (activePointersRef.current.size === 0) {
        pinchModeRef.current = false;
        pinchBaseRef.current = null;
      }
      return;
    }

    if (drawingPointerIdRef.current === e.pointerId && !pinchModeRef.current) {
      if (activeStrokeRef.current) {
        const stroke = activeStrokeRef.current;
        if (!timeExpired && !submittingRef.current)
          stroke.points.push(getLogicalPoint(e.clientX, e.clientY, e.pointerType === 'pen' ? e.pressure : 0.5));
        stroke.points = simplifyPoints(stroke.points);
        activeStrokeRef.current = null;
        drawingPointerIdRef.current = null;
        commitOp(stroke);
      } else if (activeShapeRef.current) {
        const shape = activeShapeRef.current;
        if (!timeExpired && !submittingRef.current) {
          const pt = getLogicalPoint(e.clientX, e.clientY, .5);
          shape.x2 = pt.x;
          shape.y2 = pt.y;
        }
        activeShapeRef.current = null;
        drawingPointerIdRef.current = null;
        commitOp(shape);
      }
    }

    if (activePointersRef.current.size === 0) {
      pinchModeRef.current = false;
      pinchBaseRef.current = null;
    }
  };

  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    if (document.activeElement !== displayCanvasRef.current && !e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const wrap = wrapRef.current;
    const vw = wrap?.clientWidth ?? 360;
    const vh = wrap?.clientHeight ?? 270;
    const delta = e.deltaY < 0 ? 1.15 : 0.87;
    setView((prev) => clampViewTransform({ ...prev, scale: prev.scale * delta }, vw, vh));
  };

  // Keyboard drawing fallback + undo/redo shortcuts
  const onKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    if (readOnly || paused || timeExpired || submittingRef.current) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      e.preventDefault();
      handleUndo();
      return;
    }
    if (mod && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
      e.preventDefault();
      handleRedo();
      return;
    }
    if (e.key === 'Escape') {
      rollbackUncommitted();
      kbCursorRef.current.down = false;
      kbCursorRef.current.active = false;
      renderDisplay();
      return;
    }

    const step = e.shiftKey ? 28 : 10;
    const k = kbCursorRef.current;
    let moved = false;
    if (e.key === 'ArrowLeft') {
      k.x = Math.max(0, k.x - step);
      moved = true;
    } else if (e.key === 'ArrowRight') {
      k.x = Math.min(ARTBOARD_WIDTH, k.x + step);
      moved = true;
    } else if (e.key === 'ArrowUp') {
      k.y = Math.max(0, k.y - step);
      moved = true;
    } else if (e.key === 'ArrowDown') {
      k.y = Math.min(ARTBOARD_HEIGHT, k.y + step);
      moved = true;
    } else if (e.key === ' ') {
      e.preventDefault();
      k.active = true;
      if (!k.down) {
        k.down = true;
        activeStrokeRef.current = {
          kind: 'stroke',
          id: `kb_${Date.now()}`,
          tool: ['pencil', 'marker', 'highlighter', 'eraser'].includes(tool)
            ? (tool as 'pencil' | 'marker' | 'highlighter' | 'eraser')
            : 'pencil',
          color: tool === 'eraser' ? '#FFFFFF' : color,
          width,
          opacity: tool === 'eraser' ? 1 : opacity,
          points: [{ x: k.x, y: k.y, p: 0.5 }],
        };
      } else {
        k.down = false;
        if (activeStrokeRef.current) {
          const st = activeStrokeRef.current;
          activeStrokeRef.current = null;
          st.points = simplifyPoints(st.points);
          commitOp(st);
        }
      }
      renderDisplay();
      return;
    }
    if (moved) {
      e.preventDefault();
      k.active = true;
      if (k.down && activeStrokeRef.current) {
        activeStrokeRef.current.points.push({ x: k.x, y: k.y, p: 0.5 });
      }
      renderDisplay();
    }
  };

  const handleDoneClick = async () => {
    if (!onDone || submittingRef.current || readOnly || timeExpired) return;
    const exp = await exportArtboard(true);
    if (!exp.hasInk) {
      setConfirmBlank(true);
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await onDone(exp);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleSubmitBlankConfirmed = async () => {
    setConfirmBlank(false);
    if (!onDone || submittingRef.current || timeExpired) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const exp = await exportArtboard();
      await onDone({ ...exp, hasInk: false });
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  // At zero, capture the complete visible sheet, even if a finger is still
  // down. The server waits briefly for this final upload before sealing.
  useEffect(() => {
    if (!timeExpired || paused || readOnly || !onDone || autoFinalizedRef.current || submittingRef.current) return;
    autoFinalizedRef.current = true;
    submittingRef.current = true;
    setSubmitting(true);
    if (draftTimerRef.current !== null) clearTimeout(draftTimerRef.current);
    void exportArtboard(true).then(exp => {
      if (storageKey) {
        try { localStorage.setItem(storageKey, JSON.stringify(exp.ops)); } catch { /* Storage full. */ }
      }
      return onDone(exp);
    }).catch(() => setSaveStatus('unsynced')).finally(() => setSubmitting(false));
  }, [timeExpired, paused, readOnly, onDone, exportArtboard, submitting, storageKey]);

  const isShapeTool = tool === 'line' || tool === 'rect' || tool === 'ellipse';
  const zoomPercent = Math.round(view.scale * 100);

  return (
    <div className="studio-shell">
      {/* Single dedicated prompt strip — never overlaps drawing */}
      <div className="studio-prompt-bar">
        <div className="studio-prompt-text">
          <span style={{ color: 'var(--red)', marginRight: 6, fontSize: '0.88em' }}>{promptLabel}</span>
          <span>{promptText}</span>
          {promptIsRecovery && (
            <span className="pill pill--yellow" style={{ marginLeft: 8, fontSize: '0.72rem', padding: '1px 6px' }}>
              Bonus prompt
            </span>
          )}
        </div>
        {timerText !== null && (
          <span
            className={`timer-badge ${timerUrgent ? 'timer-badge--urgent' : ''}`}
            aria-label="Time remaining"
          >
            {paused ? 'PAUSED' : timerText}
          </span>
        )}
      </div>

      {/* White 4:3 interactive artboard */}
      <div
        ref={wrapRef}
        className={`studio-board-wrap canvas-stage ${expanded ? 'studio-board-wrap--expanded' : ''} ${soloMode ? 'studio-board-wrap--solo' : ''}`}
      >
        <div
          style={{
            width: '100%',
            height: '100%',
            transform: `translate(${view.tx}px, ${view.ty}px) scale(${view.scale})`,
            transformOrigin: 'center center',
            willChange: 'transform',
          }}
        >
          <canvas
            ref={displayCanvasRef}
            className="studio-canvas"
            tabIndex={0}
            aria-label="Drawing canvas. Drag to draw, pinch with two fingers to zoom, or use Arrow keys and Space."
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={(e) => finishPointer(e, false)}
            onPointerCancel={(e) => finishPointer(e, true)}
            onLostPointerCapture={(e) => finishPointer(e, true)}
            onWheel={onWheel}
            onKeyDown={onKeyDown}
          />
        </div>

        {/* Non-intrusive saved/unsynced pill */}
        {saveStatus !== 'idle' && (
          <div
            className={`studio-status-chip ${saveStatus === 'unsynced' ? 'studio-status-chip--unsynced' : ''}`}
            aria-live="polite"
          >
            {saveStatus === 'saving'
              ? 'Saving...'
              : saveStatus === 'saved'
                ? 'Draft saved'
                : 'Unsynced'}
          </div>
        )}

        {paused && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: 'rgba(23, 40, 58, 0.55)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#FFF8E8',
              fontFamily: 'var(--font-display)',
              fontSize: '1.5rem',
            }}
          >
            Paused by host
          </div>
        )}
      </div>

      {/* Compact Toolbar */}
      {!expanded && (
        <div className="studio-toolbar">
          {/* Row 1: Tools + Undo/Redo */}
          <div className="tool-row" role="toolbar" aria-label="Drawing tools">
            {TOOL_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`tool-btn ${tool === item.id ? 'tool-btn--active' : ''}`}
                aria-pressed={tool === item.id}
                aria-label={item.label}
                disabled={readOnly || paused || timeExpired}
                onClick={() => selectTool(item.id)}
              >
                <span style={{ fontSize: '1.05rem', lineHeight: 1 }} aria-hidden="true">
                  {item.glyph}
                </span>
                <span>{item.label}</span>
              </button>
            ))}
            <button
              type="button"
              className="tool-btn"
              aria-label="Undo"
              disabled={readOnly || paused || timeExpired || undoCount === 0}
              onClick={handleUndo}
            >
              <span style={{ fontSize: '1.05rem' }} aria-hidden="true">↶</span>
              <span>Undo</span>
            </button>
            <button
              type="button"
              className="tool-btn"
              aria-label="Redo"
              disabled={readOnly || paused || timeExpired || redoCount === 0}
              onClick={handleRedo}
            >
              <span style={{ fontSize: '1.05rem' }} aria-hidden="true">↷</span>
              <span>Redo</span>
            </button>
            <button
              type="button"
              className="tool-btn"
              aria-label="Clear canvas"
              disabled={readOnly || paused || timeExpired || undoCount === 0}
              onClick={() => setConfirmClear(true)}
            >
              <span style={{ fontSize: '1rem' }} aria-hidden="true">✕</span>
              <span>Clear</span>
            </button>
          </div>

          {/* Row 2: Color swatches + custom picker + expand options */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <div className={`swatch-grid ${drawerOpen ? 'swatch-grid--expanded' : ''}`} role="group" aria-label="Colors">
              {COLOR_SWATCHES.map((sw) => {
                const active = color.toUpperCase() === sw.hex.toUpperCase();
                const isLight = ['#FFFFFF', '#FCE4D6', '#FDE047', '#F4C75B', '#CBD5E1', '#A3E635', '#F1C27D'].includes(
                  sw.hex.toUpperCase()
                );
                return (
                  <button
                    key={sw.hex}
                    type="button"
                    className={`swatch-btn ${active ? 'swatch-btn--active' : ''}`}
                    style={{ background: sw.hex }}
                    aria-label={`${sw.name}${active ? ' (selected)' : ''}`}
                    aria-pressed={active}
                    disabled={readOnly || paused || timeExpired}
                    onClick={() => {
                      pushColorRecent(sw.hex);
                      if (tool === 'eraser') setTool(prevPaintToolRef.current === 'eraser' ? 'pencil' : prevPaintToolRef.current);
                    }}
                  >
                    {active && (
                      <span
                        aria-hidden="true"
                        style={{
                          color: isLight ? '#17283A' : '#FFFFFF',
                          fontWeight: 900,
                          fontSize: '0.85rem',
                          pointerEvents: 'none',
                        }}
                      >
                        ✓
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <label
              className="tool-btn editable-field"
              style={{ width: 44, height: 44, padding: 2, overflow: 'hidden', position: 'relative' }}
              title="Custom color picker"
              aria-label="Custom color picker"
            >
              <input
                type="color"
                value={color}
                disabled={readOnly || paused || timeExpired}
                onChange={(e) => pushColorRecent(e.target.value)}
                aria-label="Pick custom color"
                style={{ width: '100%', height: '100%', border: 'none', padding: 0, cursor: 'pointer', background: 'none' }}
              />
            </label>
          </div>

          {/* Brush size presets + toggle drawer */}
          <div className="studio-controls-row">
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              {WIDTH_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`tool-btn ${width === preset ? 'tool-btn--active' : ''}`}
                  style={{ minWidth: 38, minHeight: 38, padding: '2px 4px' }}
                  aria-label={`Brush size ${preset}`}
                  aria-pressed={width === preset}
                  onClick={() => setWidth(preset)}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      width: Math.max(4, Math.min(20, preset * 0.65)),
                      height: Math.max(4, Math.min(20, preset * 0.65)),
                      borderRadius: '50%',
                      background: tool === 'eraser' ? '#FFFFFF' : color,
                      border: '1.5px solid #17283A',
                    }}
                  />
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`btn btn--sm ${drawerOpen ? 'btn--yellow' : ''}`}
              onClick={() => setDrawerOpen((v) => !v)}
              aria-expanded={drawerOpen}
            >
              {drawerOpen ? 'Less' : 'More'}
            </button>
            {isShapeTool && (
              <button
                type="button"
                className={`btn btn--sm ${shapeFilled ? 'btn--blue' : ''}`}
                onClick={() => setShapeFilled((v) => !v)}
              >
                {shapeFilled ? 'Filled' : 'Outline'}
              </button>
            )}
          </div>

          {drawerOpen && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 4, borderTop: '1px dashed var(--paper-deep)' }}>
              <div className="studio-controls-row">
                <span style={{ minWidth: 62 }}>Size: {width}</span>
                <input
                  type="range"
                  min={1}
                  max={64}
                  value={width}
                  aria-label="Brush width slider"
                  onChange={(e) => setWidth(Number(e.target.value))}
                />
              </div>
              <div className="studio-controls-row">
                <span style={{ minWidth: 62 }}>Opacity: {Math.round(opacity * 100)}%</span>
                <input
                  type="range"
                  min={10}
                  max={100}
                  value={Math.round(opacity * 100)}
                  aria-label="Brush opacity slider"
                  onChange={(e) => setOpacity(Number(e.target.value) / 100)}
                />
              </div>
              <div className="studio-controls-row">
                <span>Recent:</span>
                {recentColors.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    className="swatch-btn"
                    style={{ background: hex, width: 28, height: 28, minWidth: 28 }}
                    aria-label={`Recent color ${hex}`}
                    onClick={() => pushColorRecent(hex)}
                  />
                ))}
                <span style={{ marginLeft: 'auto', fontSize: '0.8rem' }}>Zoom {zoomPercent}%</span>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => {
                    const wrap = wrapRef.current;
                    setView((v) => clampViewTransform({ ...v, scale: v.scale + 0.5 }, wrap?.clientWidth ?? 360, wrap?.clientHeight ?? 270));
                  }}
                >
                  +
                </button>
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => setView({ scale: 1, tx: 0, ty: 0 })}
                >
                  Reset
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Prominent thumb-reachable action bar */}
      <div className="studio-action-bar">
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? 'Show Tools' : 'Expand'}
          </button>
          {expanded && (
            <button type="button" className="btn btn--sm" onClick={handleUndo} disabled={undoCount === 0}>
              Undo
            </button>
          )}
          {view.scale > 1.05 && (
            <button type="button" className="btn btn--sm" onClick={() => setView({ scale: 1, tx: 0, ty: 0 })}>
              Fit {zoomPercent}%
            </button>
          )}
          {soloMode && onSaveToGallery && (
            <button
              type="button"
              className="btn btn--yellow btn--sm"
              onClick={async () => {
                const exp = await exportArtboard();
                onSaveToGallery(exp);
              }}
            >
              Save
            </button>
          )}
        </div>

        {onDone && (
          <button
            type="button"
            className="btn btn--primary"
            style={{ minWidth: 112 }}
            disabled={readOnly || paused || submitting || timeExpired}
            onClick={() => void handleDoneClick()}
          >
            {timeExpired || submitting ? 'Sending...' : doneLabel}
          </button>
        )}
      </div>

      <ConfirmModal
        open={confirmClear}
        title="Clear your drawing?"
        body="This clears the whole sheet. You can still bring it back with Undo."
        confirmLabel="Clear all"
        cancelLabel="Keep drawing"
        onConfirm={() => {
          setConfirmClear(false);
          commitOp({ kind: 'clear', id: `clr_${Date.now()}` });
        }}
        onCancel={() => setConfirmClear(false)}
      />

      <ConfirmModal
        open={confirmBlank}
        title="Submit blank?"
        body="Your sheet is empty right now. If you pass it along, the next player will get a bonus prompt instead."
        confirmLabel="Submit blank"
        cancelLabel="Keep drawing"
        onConfirm={() => void handleSubmitBlankConfirmed()}
        onCancel={() => setConfirmBlank(false)}
      />
    </div>
  );
};
