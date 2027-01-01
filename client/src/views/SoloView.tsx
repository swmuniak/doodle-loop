import React, { useEffect, useRef, useState } from 'react';
import { BUNDLED_DOODLES } from '@shared/bundledDoodles';
import { loadPromptPack } from '@shared/prompts';
import { BundledDoodleSvg } from '../components/art/BundledDoodleSvg';
import { DoodleLogoLight } from '../components/art/DoodleLogo';
import { ConfirmModal } from '../components/ConfirmModal';
import { DrawingStudio, type StudioExport } from '../components/studio/DrawingStudio';
import { triggerBlobDownload } from '../utils/collageExport';
import { attachGameSurfaceGuards } from '../utils/touchGuard';

const SOLO_CLASSIC_PROMPTS = loadPromptPack('classic', 'family');

interface SoloSavedItem {
  id: string;
  prompt: string;
  dataUrl: string;
  createdAt: number;
}

const SOLO_KEY = 'doodleloop:solo-gallery';

function loadSoloGallery(): SoloSavedItem[] {
  try {
    const raw = localStorage.getItem(SOLO_KEY);
    return raw ? (JSON.parse(raw) as SoloSavedItem[]) : [];
  } catch {
    return [];
  }
}

export const SoloView: React.FC<{
  onNavigate: (path: string) => void;
  onToast: (msg: string, isError?: boolean) => void;
}> = ({ onNavigate, onToast }) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [mode, setMode] = useState<'hub' | 'draw' | 'timed' | 'guess' | 'gallery'>('hub');
  const [prompt, setPrompt] = useState(
    () => SOLO_CLASSIC_PROMPTS[Math.floor(Math.random() * SOLO_CLASSIC_PROMPTS.length)].text
  );
  const [doodleIdx, setDoodleIdx] = useState(0);
  const [guess, setGuess] = useState('');
  const [guessResult, setGuessResult] = useState<string | null>(null);
  const [timeLeft, setTimeLeft] = useState(60);
  const [gallery, setGallery] = useState<SoloSavedItem[]>(() => loadSoloGallery());
  const [confirmClearGallery, setConfirmClearGallery] = useState(false);

  useEffect(() => {
    if (!rootRef.current) return;
    return attachGameSurfaceGuards(rootRef.current);
  }, []);

  useEffect(() => {
    if (mode !== 'timed' || timeLeft <= 0) return;
    const id = window.setInterval(() => setTimeLeft((t) => Math.max(0, t - 1)), 1000);
    return () => clearInterval(id);
  }, [mode, timeLeft]);

  const saveLocalItem = (exp: StudioExport, label: string) => {
    const item: SoloSavedItem = {
      id: `solo_${Date.now()}`,
      prompt: label,
      dataUrl: `data:${exp.mime};base64,${exp.base64}`,
      createdAt: Date.now(),
    };
    const next = [item, ...gallery].slice(0, 24);
    setGallery(next);
    try {
      localStorage.setItem(SOLO_KEY, JSON.stringify(next));
      onToast('Saved to Solo Collection!');
    } catch {
      onToast('Gallery storage full — export as PNG instead.', true);
    }
  };

  const nextRandomPrompt = () => {
    setPrompt(
      SOLO_CLASSIC_PROMPTS[Math.floor(Math.random() * SOLO_CLASSIC_PROMPTS.length)].text
    );
    setTimeLeft(60);
  };

  const currentDoodle = BUNDLED_DOODLES[doodleIdx % BUNDLED_DOODLES.length];

  const checkSoloGuess = (e: React.FormEvent) => {
    e.preventDefault();
    const g = guess.trim().toLowerCase();
    if (!g) return;
    const hit =
      currentDoodle.title.toLowerCase() === g ||
      currentDoodle.hints.some((h) => g.includes(h.toLowerCase()));
    setGuessResult(
      hit
        ? `Yes! It’s "${currentDoodle.title}".`
        : `Good try! This doodle is "${currentDoodle.title}".`
    );
  };

  return (
    <div ref={rootRef} className="phone-shell game-surface" style={{ maxWidth: 920 }}>
      <header className="phone-topbar">
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => (mode === 'hub' ? onNavigate('/') : setMode('hub'))}>
          {mode === 'hub' ? 'Home' : 'Solo Menu'}
        </button>
        <DoodleLogoLight size="sm" />
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setMode('gallery')}>
          Saved ({gallery.length})
        </button>
      </header>

      {mode === 'hub' && (
        <main className="paper-sheet anim-paper-in" style={{ padding: 24 }}>
          <h1 style={{ fontSize: '2rem', marginBottom: 8 }}>Solo Studio</h1>
          <p style={{ color: 'var(--ink-soft)', margin: '0 0 20px' }}>
            Practice drawing with the full toolkit, take a 60-second prompt challenge, or guess our original sketchbook doodles.
          </p>
          <div className="solo-grid">
            <button type="button" className="btn btn--yellow btn--lg" onClick={() => setMode('draw')}>
              Free Draw
            </button>
            <button
              type="button"
              className="btn btn--primary btn--lg"
              onClick={() => {
                nextRandomPrompt();
                setMode('timed');
              }}
            >
              60s Challenge
            </button>
            <button
              type="button"
              className="btn btn--blue btn--lg"
              onClick={() => {
                setDoodleIdx(Math.floor(Math.random() * BUNDLED_DOODLES.length));
                setGuess('');
                setGuessResult(null);
                setMode('guess');
              }}
            >
              Guess the Doodle
            </button>
            <button type="button" className="btn btn--lg" onClick={() => setMode('gallery')}>
              Local Collection
            </button>
          </div>
        </main>
      )}

      {(mode === 'draw' || mode === 'timed') && (
        <main style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn--sm" onClick={nextRandomPrompt}>
              New Prompt
            </button>
          </div>
          <DrawingStudio
            soloMode
            promptLabel={mode === 'timed' ? 'Challenge:' : 'Sketch idea:'}
            promptText={mode === 'draw' ? 'Free Draw — make anything!' : prompt}
            timerText={mode === 'timed' ? `${timeLeft}s` : null}
            timerUrgent={mode === 'timed' && timeLeft <= 10}
            storageKey={`solo:${mode}:${mode === 'timed' ? prompt : 'free'}`}
            onSaveToGallery={(exp) => saveLocalItem(exp, mode === 'draw' ? 'Free Draw' : prompt)}
            onDone={async (exp) => {
              const res = await fetch(`data:${exp.mime};base64,${exp.base64}`);
              const blob = await res.blob();
              triggerBlobDownload(blob, `doodle-loop-solo.${exp.mime === 'image/webp' ? 'webp' : 'png'}`);
              onToast('Artwork exported!');
            }}
            doneLabel="Export PNG"
          />
        </main>
      )}

      {mode === 'guess' && (
        <main className="paper-sheet anim-paper-in" style={{ padding: 20, maxWidth: 640, margin: '0 auto', width: '100%', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h1 style={{ fontSize: '1.5rem' }}>Guess the Doodle</h1>
            <span className="pill">{doodleIdx + 1} / {BUNDLED_DOODLES.length}</span>
          </div>
          <div style={{ aspectRatio: '4 / 3', border: '3px solid var(--ink)', borderRadius: 12, overflow: 'hidden', background: '#FFF' }}>
            <BundledDoodleSvg doodle={currentDoodle} />
          </div>
          <form onSubmit={checkSoloGuess} style={{ display: 'flex', gap: 8 }}>
            <input
              id="solo-guess-input"
              className="input editable-field"
              value={guess}
              onChange={(e) => setGuess(e.target.value)}
              placeholder="What is this drawing?"
            />
            <button type="submit" className="btn btn--primary">Check</button>
          </form>
          {guessResult && (
            <div className="pill pill--yellow" style={{ padding: '10px 14px', justifyContent: 'center', fontSize: '1rem' }}>
              {guessResult}
            </div>
          )}
          <button
            type="button"
            className="btn btn--blue"
            onClick={() => {
              setDoodleIdx((i) => (i + 1) % BUNDLED_DOODLES.length);
              setGuess('');
              setGuessResult(null);
            }}
          >
            Next Doodle
          </button>
        </main>
      )}

      {mode === 'gallery' && (
        <main className="paper-sheet anim-paper-in" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <h1 style={{ fontSize: '1.5rem' }}>Local Solo Collection</h1>
            {gallery.length > 0 && (
              <button type="button" className="btn btn--sm btn--danger" onClick={() => setConfirmClearGallery(true)}>
                Clear History
              </button>
            )}
          </div>
          {gallery.length === 0 ? (
            <p style={{ color: 'var(--ink-soft)' }}>No saved drawings yet. Draw something and tap Save!</p>
          ) : (
            <div className="solo-gallery-grid">
              {gallery.map((item) => (
                <div key={item.id} className="solo-gallery-card">
                  <img src={item.dataUrl} alt={item.prompt} />
                  <div style={{ fontSize: '0.82rem', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.prompt}
                  </div>
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={async () => {
                      const res = await fetch(item.dataUrl);
                      const blob = await res.blob();
                      triggerBlobDownload(blob, `doodle-loop-${item.id}.png`);
                    }}
                  >
                    Export
                  </button>
                </div>
              ))}
            </div>
          )}
        </main>
      )}

      <ConfirmModal
        open={confirmClearGallery}
        title="Clear local solo gallery?"
        body="This permanently removes your locally saved solo drawings from this browser."
        confirmLabel="Clear All"
        danger
        onConfirm={() => {
          setGallery([]);
          localStorage.removeItem(SOLO_KEY);
          setConfirmClearGallery(false);
          onToast('Solo collection cleared.');
        }}
        onCancel={() => setConfirmClearGallery(false)}
      />
    </div>
  );
};
