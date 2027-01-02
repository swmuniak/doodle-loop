import React, { useState } from 'react';
import {
  clearLastPlayerSession,
  createRoom,
  loadLastPlayerSession,
  saveSessionCred,
  type LastPlayerSession,
} from '../api';
import { AvatarIcon } from '../components/art/AvatarIcon';
import { DoodleLogo } from '../components/art/DoodleLogo';
import { unlockTvAudio } from '../utils/sound';

export const LandingView: React.FC<{
  onNavigate: (path: string) => void;
  onToast: (msg: string, isError?: boolean) => void;
}> = ({ onNavigate, onToast }) => {
  const [creating, setCreating] = useState(false);
  const [lastSession, setLastSession] = useState<LastPlayerSession | null>(() =>
    loadLastPlayerSession()
  );

  const handleCreate = async () => {
    if (creating) return;
    unlockTvAudio();
    setCreating(true);
    try {
      const res = await createRoom();
      saveSessionCred(`tv:${res.code}`, {
        roomId: res.roomId,
        code: res.code,
        hostControlToken: res.hostControlToken,
        displayOnlyToken: res.displayOnlyToken,
      });
      onNavigate(`/tv/${res.code}`);
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Could not create room.', true);
    } finally {
      setCreating(false);
    }
  };

  return (
    <main className="landing-shell">
      <section className="paper-sheet landing-card anim-paper-in">
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 14 }}>
          <DoodleLogo size="lg" />
        </div>

        <h1 className="sr-only">Doodle Loop — Drawing Telephone Party Game</h1>

        <p
          style={{
            fontSize: 'clamp(1.05rem, 2.4vw, 1.3rem)',
            color: 'var(--ink-soft)',
            fontWeight: 700,
            maxWidth: 580,
            margin: '0 auto 18px',
          }}
        >
          Sketch a secret phrase, pass it along, guess what you see, and watch every story hilariously drift on the big screen.
        </p>

        {/* Original stationery character showcase */}
        <div
          aria-hidden="true"
          style={{
            display: 'flex',
            justifyContent: 'center',
            gap: 8,
            flexWrap: 'wrap',
            marginBottom: 18,
          }}
        >
          {(['nib', 'crayon', 'brushy', 'marker', 'chalky', 'inky', 'rubby', 'ruler'] as const).map((id) => (
            <AvatarIcon key={id} avatarId={id} size={44} />
          ))}
        </div>

        {lastSession && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              marginBottom: 14,
              flexWrap: 'wrap',
            }}
          >
            <button
              id="btn-resume-session"
              type="button"
              className="btn btn--green btn--lg"
              onClick={() => onNavigate(`/play/${lastSession.code}`)}
            >
              Resume as {lastSession.nickname} (Room {lastSession.code})
            </button>
            <button
              type="button"
              className="btn btn--sm"
              aria-label="Dismiss saved session"
              onClick={() => {
                clearLastPlayerSession(lastSession.code);
                setLastSession(null);
              }}
            >
              ×
            </button>
          </div>
        )}

        <div className="landing-actions">
          <button
            id="btn-create-room"
            type="button"
            className="btn btn--primary btn--lg"
            disabled={creating}
            onClick={() => void handleCreate()}
          >
            {creating ? 'Opening Room...' : 'Create Room (TV)'}
          </button>
          <button
            id="btn-join-room"
            type="button"
            className="btn btn--blue btn--lg"
            onClick={() => onNavigate('/join')}
          >
            Join Room (Phone)
          </button>
          <button
            id="btn-play-solo"
            type="button"
            className="btn btn--yellow btn--lg"
            onClick={() => onNavigate('/solo')}
          >
            Play Solo
          </button>
        </div>

        <div
          style={{
            marginTop: 28,
            paddingTop: 18,
            borderTop: '2px dashed var(--paper-deep)',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            gap: 12,
            textAlign: 'left',
          }}
        >
          {[
            ['1. Pick a Clue', 'Choose a simple secret clue on your phone.'],
            ['2. Draw It First', 'Sketch your own clue, then pass it along.'],
            ['3. Pass & Guess', 'Only see the picture or guess before you — no peeking!'],
            ['4. Big Reveal', 'Watch every story unfold step by step on TV.'],
          ].map(([title, desc]) => (
            <div key={title}>
              <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, color: 'var(--red-dark)' }}>
                {title}
              </div>
              <div style={{ fontSize: '0.9rem', color: 'var(--ink-soft)' }}>{desc}</div>
            </div>
          ))}
        </div>
        <p style={{ marginTop: 14, fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
          Local bot drawings use adapted sketches from the <a href="https://github.com/googlecreativelab/quickdraw-dataset" target="_blank" rel="noreferrer">Quick, Draw! Dataset</a> by Google, Inc., <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>. Sketches are selected, resized, recolored and combined into scenes. In games with AI bots, only the bot’s current drawing or clue may be processed by Google Gemini; avoid personal or identifying information.
        </p>
      </section>
    </main>
  );
};
