import React, { useEffect, useRef } from 'react';
import { attachCanvasTouchGuards } from '../utils/touchGuard';

/**
 * Local-only playful waiting scratchpad. Never communicates with the server or touches live submissions.
 */
export const MiniScratchpad: React.FC = () => {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const drawing = useRef(false);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    return attachCanvasTouchGuards(canvas);
  }, []);

  const pt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * e.currentTarget.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * e.currentTarget.height,
    };
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontFamily: 'var(--font-display)', fontSize: '0.9rem', color: 'var(--ink-soft)' }}>
          Scratchpad (just for fun — stays on your phone)
        </span>
        <button
          type="button"
          className="btn btn--sm"
          onClick={() => {
            const ctx = ref.current?.getContext('2d');
            if (ctx && ref.current) {
              ctx.fillStyle = '#FFFFFF';
              ctx.fillRect(0, 0, ref.current.width, ref.current.height);
            }
          }}
        >
          Clear
        </button>
      </div>
      <canvas
        ref={ref}
        width={480}
        height={240}
        className="canvas-stage"
        style={{
          width: '100%',
          aspectRatio: '2 / 1',
          background: '#FFFFFF',
          border: '2px solid var(--ink)',
          borderRadius: 'var(--r-md)',
          display: 'block',
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drawing.current = true;
          const p = pt(e);
          const ctx = e.currentTarget.getContext('2d');
          if (!ctx) return;
          ctx.fillStyle = '#3668B8';
          ctx.beginPath();
          ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
        }}
        onPointerMove={(e) => {
          if (!drawing.current) return;
          const p = pt(e);
          const ctx = e.currentTarget.getContext('2d');
          if (!ctx) return;
          ctx.strokeStyle = '#3668B8';
          ctx.lineWidth = 6;
          ctx.lineCap = 'round';
          ctx.lineTo(p.x, p.y);
          ctx.stroke();
        }}
        onPointerUp={() => {
          drawing.current = false;
        }}
        onPointerCancel={() => {
          drawing.current = false;
        }}
      />
    </div>
  );
};
