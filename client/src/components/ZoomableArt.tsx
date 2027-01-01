import React, { useRef, useState } from 'react';
import { AuthorizedImg } from './AuthorizedImg';

export const ZoomableArt: React.FC<{
  assetUrl?: string;
  token: string | null;
  alt: string;
}> = ({ assetUrl, token, alt }) => {
  const [scale, setScale] = useState(1);
  const [tx, setTx] = useState(0);
  const [ty, setTy] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const pinchBase = useRef<{ dist: number; scale: number; tx: number; ty: number; mx: number; my: number } | null>(null);

  const onPointerDown = (e: React.PointerEvent) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.current.size === 2) {
      const [a, b] = [...ptrs.current.values()];
      pinchBase.current = {
        dist: Math.max(10, Math.hypot(b.x - a.x, b.y - a.y)),
        scale,
        tx,
        ty,
        mx: (a.x + b.x) / 2,
        my: (a.y + b.y) / 2,
      };
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!ptrs.current.has(e.pointerId)) return;
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.current.size === 2 && pinchBase.current) {
      const [a, b] = [...ptrs.current.values()];
      const dist = Math.hypot(b.x - a.x, b.y - a.y);
      const nextScale = Math.max(1, Math.min(4, pinchBase.current.scale * (dist / pinchBase.current.dist)));
      setScale(nextScale);
      if (nextScale > 1) {
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        setTx(pinchBase.current.tx + (mx - pinchBase.current.mx));
        setTy(pinchBase.current.ty + (my - pinchBase.current.my));
      } else {
        setTx(0);
        setTy(0);
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    ptrs.current.delete(e.pointerId);
    if (ptrs.current.size < 2) pinchBase.current = null;
  };

  const reset = () => {
    setScale(1);
    setTx(0);
    setTy(0);
  };

  return (
    <>
      <div
        className="canvas-stage"
        style={{
          position: 'relative',
          width: '100%',
          aspectRatio: '4 / 3',
          maxHeight: '46dvh',
          background: '#FFFFFF',
          border: '3px solid var(--ink)',
          borderRadius: 'var(--r-md)',
          overflow: 'hidden',
          margin: '0 auto',
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div
          style={{
            width: '100%',
            height: '100%',
            transform: `translate(${tx}px, ${ty}px) scale(${scale})`,
            transformOrigin: 'center center',
          }}
        >
          <AuthorizedImg
            src={assetUrl}
            token={token}
            alt={alt}
            style={{ width: '100%', height: '100%', objectFit: 'contain', background: '#FFFFFF' }}
          />
        </div>
        <div style={{ position: 'absolute', right: 8, bottom: 8, display: 'flex', gap: 6 }}>
          {scale > 1.05 && (
            <button type="button" className="btn btn--sm" onClick={reset}>
              Reset
            </button>
          )}
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => setFullscreen(true)}
            aria-label="Expand drawing fullscreen"
          >
            Expand
          </button>
        </div>
      </div>

      {fullscreen && (
        <div className="fullscreen-art" onClick={() => setFullscreen(false)}>
          <AuthorizedImg src={assetUrl} token={token} alt={alt} />
          <button type="button" className="btn btn--yellow" onClick={() => setFullscreen(false)}>
            Close Preview
          </button>
        </div>
      )}
    </>
  );
};
