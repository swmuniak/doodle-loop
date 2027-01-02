import React, { useEffect, useRef, useState } from 'react';
import { AWARD_META, PACK_OPTIONS, REACTION_META, TEMPOS } from '@shared/constants';
import type { DisclosedChainView, GameMode, PromptPackId, TempoId, TvSnapshot } from '@shared/types';
import { clearSessionCred, loadSessionCred, lookupRoomByCode, rejoinRoom, sendRoomAction } from '../api';
import { AvatarIcon } from '../components/art/AvatarIcon';
import { DoodleLogoLight } from '../components/art/DoodleLogo';
import { AuthorizedImg } from '../components/AuthorizedImg';
import { ConfirmModal } from '../components/ConfirmModal';
import { useRoomSocket } from '../hooks/useRoomSocket';
import { formatSeconds, useServerCountdown } from '../hooks/useServerCountdown';
import { generateChainCollageBlob, triggerBlobDownload } from '../utils/collageExport';
import { isTvMuted, playRevealFlipSound, playRoundStartSound, setTvMuted, unlockTvAudio } from '../utils/sound';
import { attachGameSurfaceGuards } from '../utils/touchGuard';

export const TvView: React.FC<{
  code: string;
  readOnlyDisplay?: boolean;
  onNavigate: (path: string) => void;
  onToast: (msg: string, isError?: boolean) => void;
}> = ({ code, readOnlyDisplay = false, onNavigate, onToast }) => {
  const upperCode = code.toUpperCase();
  const [roomId, setRoomId] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [displayOnlyToken, setDisplayOnlyToken] = useState<string | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [muted, setMuted] = useState(isTvMuted());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [confirmSkipChain, setConfirmSkipChain] = useState(false);
  const [confirmKick, setConfirmKick] = useState<{ seatId: string; nickname: string } | null>(null);
  const [confirmFinishStep, setConfirmFinishStep] = useState(false);
  const [rejoinLinkModal, setRejoinLinkModal] = useState<{ nickname: string; url: string } | null>(null);
  const [interstitialStuck, setInterstitialStuck] = useState(false);
  const [fullscreenUrl, setFullscreenUrl] = useState<string | null>(null);
  const [selectedGalleryIdx, setSelectedGalleryIdx] = useState(0);
  const [exporting, setExporting] = useState(false);
  const prevPhaseRef = useRef<string | null>(null);
  const prevRevealKeyRef = useRef<string>('');

  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!rootEl) return;
    return attachGameSurfaceGuards(rootEl);
  }, [rootEl]);

  useEffect(() => {
    let alive = true;
    const init = async () => {
      try {
        if (readOnlyDisplay) {
          const hash = new URLSearchParams(window.location.hash.replace(/^#/, ''));
          const tok = hash.get('display');
          const lookup = await lookupRoomByCode(upperCode);
          if (!alive) return;
          if (!lookup.exists || !lookup.roomId || !tok) {
            setBootError('This display link is missing or expired.');
            return;
          }
          const res = await rejoinRoom(lookup.roomId, tok);
          if (!alive) return;
          conn.setSnapshot(res.snapshot as TvSnapshot);
          setRoomId(lookup.roomId);
          setToken(tok);
          return;
        }

        const cred = loadSessionCred(`tv:${upperCode}`);
        if (!cred?.roomId || !cred?.hostControlToken) {
          setBootError('Host session not found on this browser. Start a new room from the home page.');
          return;
        }
        const res = await rejoinRoom(cred.roomId, cred.hostControlToken);
        if (!alive) return;
        conn.setSnapshot(res.snapshot as TvSnapshot);
        setRoomId(cred.roomId);
        setToken(cred.hostControlToken);
        setDisplayOnlyToken(cred.displayOnlyToken ?? null);
      } catch (e) {
        if (alive) setBootError(e instanceof Error ? e.message : 'Room unavailable.');
      }
    };
    void init();
    return () => {
      alive = false;
    };
  }, [upperCode, readOnlyDisplay]);

  const conn = useRoomSocket<TvSnapshot>(roomId, token);
  const snap = conn.snapshot;
  const pub = snap?.public;
  const canControl = Boolean(snap?.canControl);

  const countdown = useServerCountdown(
    pub?.deadlineAt ?? null,
    pub?.paused ?? false,
    pub?.pausedRemainingMs ?? null,
    conn.serverOffsetMs
  );

  // Reveal fallback host controls if INTERSTITIAL lingers longer than 2.5s
  useEffect(() => {
    if (pub?.phase !== 'INTERSTITIAL') {
      setInterstitialStuck(false);
      return;
    }
    const timer = window.setTimeout(() => setInterstitialStuck(true), 2500);
    return () => clearTimeout(timer);
  }, [pub?.phase, pub?.step]);

  // Subtle sound cues on phase changes
  useEffect(() => {
    if (!pub) return;
    if (prevPhaseRef.current && prevPhaseRef.current !== pub.phase) {
      if (pub.phase === 'CHOOSE' || pub.phase === 'DRAW' || pub.phase === 'GUESS') {
        playRoundStartSound();
      } else if (pub.phase === 'REVEAL') {
        playRevealFlipSound();
      }
    }
    prevPhaseRef.current = pub.phase;
    const revKey = pub.reveal ? `${pub.reveal.viewChainIndex}:${pub.reveal.viewStepIndex}` : '';
    if (revKey && revKey !== prevRevealKeyRef.current) {
      if (prevRevealKeyRef.current) playRevealFlipSound();
      prevRevealKeyRef.current = revKey;
    }
  }, [pub?.phase, pub?.reveal?.viewChainIndex, pub?.reveal?.viewStepIndex]);

  const act = async (action: Record<string, unknown>, onOk?: (extra?: Record<string, unknown>) => void) => {
    if (!roomId || !token) return;
    unlockTvAudio();
    try {
      const res = await sendRoomAction<TvSnapshot>(roomId, token, action);
      conn.setSnapshot(res.snapshot);
      onOk?.(res.extra);
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Action failed.', true);
    }
  };

  const handleCreateRejoinLink = async (seatId: string, nickname: string) => {
    if (!pub) return;
    await act({ type: 'restoreSeat', seatId }, (extra) => {
      const freshToken = typeof extra?.seatToken === 'string' ? extra.seatToken : '';
      if (!freshToken) {
        onToast('Could not generate rejoin link.', true);
        return;
      }
      const url = `${window.location.origin}/play/${pub.code}#rejoin=${freshToken}`;
      setRejoinLinkModal({ nickname, url });
    });
  };

  const handleEndRoom = async () => {
    setConfirmEnd(false);
    await act({ type: 'endRoom' }, () => {
      clearSessionCred(`tv:${upperCode}`);
      onToast('Room closed and drawings cleared.');
      onNavigate('/');
    });
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onToast(`${label} copied!`);
    } catch {
      onToast('Copy failed — select and copy manually.', true);
    }
  };

  const handleDownloadCollage = async (chain: DisclosedChainView) => {
    if (!token || exporting) return;
    setExporting(true);
    try {
      const blob = await generateChainCollageBlob(chain, token);
      triggerBlobDownload(blob, `doodle-loop-${upperCode}-${chain.originNickname.replace(/\W+/g, '-')}.png`);
      onToast('Story strip saved!');
    } catch {
      onToast('Could not generate story strip.', true);
    } finally {
      setExporting(false);
    }
  };

  if (bootError || conn.closed) {
    return (
      <main className="landing-shell">
        <div className="paper-sheet landing-card">
          <h1 style={{ fontSize: '2rem', marginBottom: 10 }}>
            {conn.closed ? 'Room Closed' : 'Could Not Open Room'}
          </h1>
          <p style={{ color: 'var(--ink-soft)', marginBottom: 20 }}>
            {conn.closed
              ? 'Thanks for playing! This room and all drawings have been cleared.'
              : bootError}
          </p>
          <button type="button" className="btn btn--primary btn--lg" onClick={() => onNavigate('/')}>
            Back to Home
          </button>
        </div>
      </main>
    );
  }

  if (!pub) {
    return (
      <main className="landing-shell">
        <div className="paper-sheet landing-card">
          <h1 style={{ fontSize: '1.8rem' }}>Opening Sketchbook Room {upperCode}...</h1>
        </div>
      </main>
    );
  }

  const joinUrl = `${window.location.origin}/j/${pub.code}`;
  const shortJoin = `${window.location.host}/j/${pub.code}`;
  const occupyingSeats = pub.seats.filter((s) => !s.left && !s.kicked);
  const humanSeats = occupyingSeats.filter((s) => !s.isBot);
  const botSeats = occupyingSeats.filter((s) => s.isBot);
  const botsActive = botSeats.length > 0;
  const canUseBots = humanSeats.length >= 2 && humanSeats.length <= 4;
  const leftColumn = Array.from({ length: 4 }, (_, i) => occupyingSeats[i] ?? null);
  const rightColumn = Array.from({ length: 4 }, (_, i) => occupyingSeats[i + 4] ?? null);

  return (
    <div ref={setRootEl} className="tv-shell game-surface">
      {/* Shared TV Topbar */}
      <header className="tv-topbar">
        <DoodleLogoLight size="sm" />
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {pub.phase !== 'LOBBY' && (
            <span className="pill pill--yellow" style={{ fontSize: '1rem' }}>
              Room <strong style={{ letterSpacing: '0.1em' }}>{pub.code}</strong>
            </span>
          )}
          {(pub.phase === 'CHOOSE' || pub.phase === 'DRAW' || pub.phase === 'GUESS') && (
            <>
              <span className="pill">
                Step {pub.step + 1} / {pub.totalSteps}
              </span>
              <span className={`timer-badge ${countdown.urgent ? 'timer-badge--urgent' : ''}`}>
                {pub.paused ? 'PAUSED' : formatSeconds(countdown.remainingSec)}
              </span>
            </>
          )}
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            aria-label={muted ? 'Unmute TV sound' : 'Mute TV sound'}
            onClick={() => {
              unlockTvAudio();
              const next = !muted;
              setMuted(next);
              setTvMuted(next);
            }}
          >
            {muted ? 'Sound Off' : 'Sound On'}
          </button>
          {canControl && (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => setConfirmEnd(true)}
            >
              End Room
            </button>
          )}
        </div>
      </header>

      {/* --- PENDING SEAT RECLAIM REQUEST BANNER (All phases) --- */}
      {canControl && (pub.reclaimRequests?.length ?? 0) > 0 && (
        <div
          role="alert"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            background: '#FFF5CC',
            border: '3px solid var(--ink)',
            borderRadius: 'var(--r-md)',
            padding: '10px 16px',
            boxShadow: '0 4px 0 rgba(23,40,58,0.2)',
          }}
        >
          {pub.reclaimRequests.map((req) => (
            <div
              key={req.requestId}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
                justifyContent: 'center',
              }}
            >
              <AvatarIcon avatarId={req.avatarId} size={34} />
              <span style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '1.05rem', color: 'var(--ink)' }}>
                {req.nickname} wants to rejoin their seat
              </span>
              <button
                type="button"
                className="btn btn--green btn--sm"
                onClick={() => void act({ type: 'approveReclaim', requestId: req.requestId })}
              >
                Approve
              </button>
              <button
                type="button"
                className="btn btn--danger btn--sm"
                onClick={() => void act({ type: 'denyReclaim', requestId: req.requestId })}
              >
                Deny
              </button>
            </div>
          ))}
        </div>
      )}

      {/* --- LOBBY --- */}
      {pub.phase === 'LOBBY' && (
        <>
          <div className="tv-lobby-grid">
            <div className="tv-seat-col">
              {leftColumn.map((seat, i) =>
                seat ? (
                  <div key={seat.seatId} className="tv-seat-card anim-paper-in">
                    <AvatarIcon avatarId={seat.avatarId} size={52} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '1.25rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {seat.nickname}
                        {seat.isBot && <span className="pill pill--blue" style={{ marginLeft: 8, fontSize: '0.68rem' }}>BOT</span>}
                        {seat.isCaptain && <span className="pill pill--yellow" style={{ marginLeft: 8, fontSize: '0.7rem' }}>Captain</span>}
                      </div>
                      <div style={{ fontSize: '0.9rem', fontWeight: 700, color: seat.isBot || seat.ready ? 'var(--green-dark)' : 'var(--ink-muted)' }}>
                        {seat.isBot ? (pub.aiBotProvider === 'gemini' ? 'Gemini / local AI' : 'Quick, Draw! AI') : !seat.connected ? 'Reconnecting...' : seat.ready ? 'Ready!' : 'Joined'}
                      </div>
                    </div>
                    {canControl && !seat.isBot && (
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        {!seat.connected && (
                          <button
                            type="button"
                            className="btn btn--sm btn--blue"
                            onClick={() => void handleCreateRejoinLink(seat.seatId, seat.nickname)}
                          >
                            Rejoin Link
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn--sm btn--danger"
                          aria-label={`Remove ${seat.nickname}`}
                          onClick={() => setConfirmKick({ seatId: seat.seatId, nickname: seat.nickname })}
                        >
                          Kick
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div key={`empty-l-${i}`} className="tv-seat-card tv-seat-card--empty">
                    <span style={{ fontFamily: 'var(--font-display)', fontSize: '1.1rem' }}>
                      Seat {i + 1} — Open
                    </span>
                  </div>
                )
              )}
            </div>

            {/* Central Join Sign */}
            <div className="paper-sheet tv-code-sign">
              <div style={{ fontFamily: 'var(--font-display)', fontSize: '1.15rem', color: 'var(--red-dark)', fontWeight: 700 }}>
                Scan the code or enter it on your phone
              </div>
              <div className="tv-room-code" aria-label={`Room code ${pub.code.split('').join(' ')}`}>
                {pub.code}
              </div>
              <div className="tv-qr-frame">
                <img
                  src={`/api/qr?text=${encodeURIComponent(joinUrl)}`}
                  alt={`QR code to join room ${pub.code}`}
                />
              </div>
              <div
                className="selectable-copy"
                style={{ fontWeight: 800, fontSize: '1rem', color: 'var(--ink-soft)' }}
              >
                {shortJoin}
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                <span className="pill pill--blue">
                  {botsActive
                    ? `${humanSeats.length} Humans + ${botSeats.length} Bots`
                    : `${occupyingSeats.length} / 8 Players`}
                </span>
                <span className="pill">{TEMPOS[pub.settings.tempo].label}</span>
                <span className="pill">
                  {botsActive
                    ? 'Quick, Draw! Loop'
                    : pub.settings.mode === 'extended_loop'
                      ? 'Extended'
                      : pub.settings.mode === 'two_player'
                        ? '2-Player Twist'
                        : 'Full Loop'}
                </span>
              </div>

              {canControl && canUseBots && (
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 8,
                    fontWeight: 800,
                    fontSize: '0.9rem',
                    cursor: 'pointer',
                    background: pub.settings.fillWithBots ? 'rgba(54, 104, 184, 0.12)' : 'rgba(23, 40, 58, 0.05)',
                    border: `2px solid ${pub.settings.fillWithBots ? 'var(--blue)' : 'rgba(23, 40, 58, 0.16)'}`,
                    borderRadius: 12,
                    padding: '8px 12px',
                    width: '100%',
                    justifyContent: 'center',
                  }}
                >
                  <input
                    id="toggle-fill-bots"
                    type="checkbox"
                    checked={Boolean(pub.settings.fillWithBots)}
                    onChange={(e) =>
                      void act({
                        type: 'updateSettings',
                        settings: { fillWithBots: e.target.checked },
                      })
                    }
                  />
                  <span>Fill to 6 with {pub.aiBotProvider === 'gemini' ? 'AI Bots (Gemini/local)' : 'Quick, Draw! Bots'} (+{6 - humanSeats.length})</span>
                </label>
              )}

              {botsActive ? (
                <p style={{ fontSize: '0.86rem', color: 'var(--ink-soft)', margin: '2px 0' }}>
                  6-player Quick, Draw! Loop: clues locked to Quick, Draw! &amp; combos. {pub.aiBotProvider === 'gemini' && 'Bot assignments may be processed by Google Gemini; use no private or identifying information.'}
                </p>
              ) : (
                occupyingSeats.length === 2 && (
                  <p style={{ fontSize: '0.88rem', color: 'var(--ink-soft)', margin: '2px 0' }}>
                    2-player Pass & Twist: 2 chains × 6 alternating draw & guess turns.
                  </p>
                )
              )}

              {canControl && (
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center', marginTop: 6 }}>
                  <button
                    id="btn-start-game"
                    type="button"
                    className="btn btn--green btn--lg"
                    disabled={humanSeats.length < 2}
                    onClick={() => void act({ type: 'start' })}
                  >
                    Start Game
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setSettingsOpen(true)}
                  >
                    Settings
                  </button>
                </div>
              )}

              {canControl && displayOnlyToken && (
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() =>
                    void copyText(
                      `${window.location.origin}/watch/${pub.code}#display=${displayOnlyToken}`,
                      'Read-only display link'
                    )
                  }
                >
                  Copy Extra Display Link
                </button>
              )}
            </div>

            <div className="tv-seat-col">
              {rightColumn.map((seat, i) =>
                seat ? (
                  <div key={seat.seatId} className="tv-seat-card anim-paper-in">
                    <AvatarIcon avatarId={seat.avatarId} size={52} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '1.25rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {seat.nickname}
                        {seat.isBot && <span className="pill pill--blue" style={{ marginLeft: 8, fontSize: '0.68rem' }}>BOT</span>}
                      </div>
                      <div style={{ fontSize: '0.9rem', fontWeight: 700, color: seat.isBot || seat.ready ? 'var(--green-dark)' : 'var(--ink-muted)' }}>
                        {seat.isBot ? (pub.aiBotProvider === 'gemini' ? 'Gemini / local AI' : 'Quick, Draw! AI') : !seat.connected ? 'Reconnecting...' : seat.ready ? 'Ready!' : 'Joined'}
                      </div>
                    </div>
                    {canControl && !seat.isBot && (
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        {!seat.connected && (
                          <button
                            type="button"
                            className="btn btn--sm btn--blue"
                            onClick={() => void handleCreateRejoinLink(seat.seatId, seat.nickname)}
                          >
                            Rejoin Link
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn--sm btn--danger"
                          aria-label={`Remove ${seat.nickname}`}
                          onClick={() => setConfirmKick({ seatId: seat.seatId, nickname: seat.nickname })}
                        >
                          Kick
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div key={`empty-r-${i}`} className="tv-seat-card tv-seat-card--empty">
                    <span style={{ fontFamily: 'var(--font-display)', fontSize: '1.1rem' }}>
                      Seat {i + 5} — Open
                    </span>
                  </div>
                )
              )}
            </div>
          </div>

          <footer
            className="paper-sheet paper-sheet--subtle"
            style={{
              padding: '10px 20px',
              display: 'flex',
              justifyContent: 'center',
              gap: '12px 24px',
              flexWrap: 'wrap',
              fontFamily: 'var(--font-display)',
              fontSize: '0.95rem',
            }}
          >
            <span>1. Pick a clue</span>
            <span>→ 2. Draw your clue</span>
            <span>→ 3. Pass &amp; guess</span>
            <span>→ 4. Keep passing</span>
            <span>→ 5. Watch stories unfold on TV!</span>
          </footer>
        </>
      )}

      {/* --- INTERSTITIAL --- */}
      {pub.phase === 'INTERSTITIAL' && (
        <main className="tv-reveal-stage" style={{ gap: 20 }}>
          <div className="paper-sheet anim-paper-in" style={{ padding: '44px 56px', textAlign: 'center', maxWidth: 680 }}>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 'clamp(2.2rem, 5vw, 3.6rem)', color: 'var(--red)', fontWeight: 700 }}>
              {pub.step === 1 ? 'Time to draw!' : 'Pass it on!'}
            </div>
            <p style={{ fontSize: '1.4rem', fontWeight: 700, color: 'var(--ink)', margin: '10px 0 0' }}>
              {pub.step === 1
                ? 'Everyone draw your own secret clue!'
                : `Next up: ${pub.interstitialNextPhase === 'DRAW' ? 'Draw the phrase you get!' : 'Guess what the drawing shows!'}`}
            </p>
          </div>
          {canControl && interstitialStuck && (
            <div className="tv-host-bar anim-paper-in">
              <button
                type="button"
                className="btn btn--green"
                onClick={() => void act({ type: 'finishStep' })}
              >
                Continue Now
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => void act({ type: 'playAgain' })}
              >
                Back to Lobby
              </button>
            </div>
          )}
        </main>
      )}

      {/* --- ACTIVE PHASE (CHOOSE / DRAW / GUESS) — ZERO SECRETS --- */}
      {(pub.phase === 'CHOOSE' || pub.phase === 'DRAW' || pub.phase === 'GUESS') && (
        <main className="tv-reveal-stage" style={{ gap: 24 }}>
          <div style={{ textAlign: 'center' }}>
            <h1 style={{ color: '#FFF8E8', fontSize: 'clamp(2rem, 4vw, 3.2rem)' }}>
              {pub.phase === 'CHOOSE'
                ? 'Choose your secret phrase!'
                : pub.phase === 'DRAW'
                  ? 'Everyone is drawing!'
                  : 'Everyone is guessing!'}
            </h1>
            <p style={{ color: 'var(--yellow)', fontFamily: 'var(--font-display)', fontSize: '1.35rem', margin: '6px 0 0' }}>
              {pub.readyCount} of {pub.activePlayerCount} ready
            </p>
          </div>

          <div className="tv-progress-grid">
            {pub.seats
              .filter((s) => !s.left && !s.kicked && !s.waitingForNextGame)
              .map((seat) => (
                <div
                  key={seat.seatId}
                  className={`paper-sheet tv-progress-card ${seat.submittedCurrentStep ? 'tv-progress-card--done' : ''}`}
                >
                  <AvatarIcon avatarId={seat.avatarId} size={56} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontFamily: 'var(--font-display)', fontSize: '1.25rem', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {seat.nickname}
                      {seat.isBot && <span className="pill pill--blue" style={{ marginLeft: 6, fontSize: '0.65rem' }}>BOT</span>}
                    </div>
                    <div style={{ fontWeight: 800, color: seat.submittedCurrentStep ? 'var(--green-dark)' : !seat.connected ? 'var(--red-dark)' : 'var(--ink-muted)' }}>
                      {!seat.connected
                        ? 'Disconnected'
                        : seat.submittedCurrentStep
                          ? 'Locked in!'
                          : seat.isBot
                            ? pub.phase === 'CHOOSE'
                              ? 'Picking clue...'
                              : pub.phase === 'DRAW'
                                ? 'Fetching sketch...'
                                : 'Analyzing sketch...'
                            : pub.phase === 'CHOOSE'
                              ? 'Picking...'
                              : pub.phase === 'DRAW'
                                ? 'Sketching...'
                                : 'Guessing...'}
                    </div>
                    {canControl && !seat.connected && (
                      <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          className="btn btn--sm btn--blue"
                          style={{ padding: '4px 8px', fontSize: '0.78rem' }}
                          onClick={() => void handleCreateRejoinLink(seat.seatId, seat.nickname)}
                        >
                          Rejoin Link
                        </button>
                        <button
                          type="button"
                          className="btn btn--sm btn--danger"
                          style={{ padding: '4px 8px', fontSize: '0.78rem' }}
                          onClick={() => setConfirmKick({ seatId: seat.seatId, nickname: seat.nickname })}
                        >
                          Kick
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))}
          </div>

          {canControl && pub.seats.some((s) => s.left && !s.kicked) && (
            <div
              className="paper-sheet paper-sheet--subtle"
              style={{
                padding: '10px 14px',
                display: 'flex',
                gap: 10,
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <span style={{ fontWeight: 800, fontSize: '0.88rem', color: 'var(--ink-soft)' }}>
                Stepped out:
              </span>
              {pub.seats
                .filter((s) => s.left && !s.kicked)
                .map((seat) => (
                  <button
                    key={seat.seatId}
                    type="button"
                    className="btn btn--sm btn--blue"
                    onClick={() => void handleCreateRejoinLink(seat.seatId, seat.nickname)}
                  >
                    Rejoin Link: {seat.nickname}
                  </button>
                ))}
            </div>
          )}

          {canControl && (
            <div className="tv-host-bar">
              <button type="button" className="btn btn--sm btn--yellow" onClick={() => void act({ type: pub.paused ? 'resume' : 'pause' })}>
                {pub.paused ? 'Resume' : 'Pause'}
              </button>
              {pub.deadlineAt !== null && !pub.extendedThisStep && (
                <button type="button" className="btn btn--sm" onClick={() => void act({ type: 'extendStep' })}>
                  +30s
                </button>
              )}
              <button type="button" className="btn btn--sm" onClick={() => setConfirmFinishStep(true)}>
                Finish Step
              </button>
              <button type="button" className="btn btn--sm" onClick={() => void act({ type: 'playAgain' })}>
                Back to Lobby
              </button>
            </div>
          )}
        </main>
      )}

      {/* --- REVEAL --- */}
      {pub.phase === 'REVEAL' && pub.reveal && (
        <main className="tv-reveal-stage">
          <div style={{ color: '#FFF8E8', fontFamily: 'var(--font-display)', fontSize: '1.25rem' }}>
            Let’s see where these went — Story {pub.reveal.viewChainIndex + 1} of {pub.reveal.totalChains}
            {pub.reveal.currentChain ? ` (${pub.reveal.currentChain.originNickname}’s chain)` : ''}
          </div>

          {pub.reveal.currentChain ? (
            <div className="tv-reveal-main">
              {(() => {
                const chain = pub.reveal!.currentChain!;
                const visible = chain.entries.filter((e) => !e.hidden);
                const curIdx = Math.min(pub.reveal!.viewStepIndex, Math.max(0, visible.length - 1));
                const current = visible[curIdx];
                const first = visible[0];
                const last = visible[visible.length - 1];
                const atFinal = chain.complete && curIdx === visible.length - 1 && visible.length > 1;
                const burst = pub.reveal!.recentReactionBurst;

                return (
                  <>
                    {atFinal ? (
                      <div className="tv-compare-grid anim-paper-in">
                        <div className="paper-sheet" style={{ padding: 24, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
                          <span className="pill pill--red">Started as</span>
                          <div style={{ fontFamily: 'var(--font-display)', fontSize: 'clamp(1.6rem, 2.8vw, 2.4rem)', fontWeight: 700, textAlign: 'center' }}>
                            “{first?.text ?? '(Skipped)'}”
                          </div>
                          <div style={{ fontWeight: 700, color: 'var(--ink-soft)' }}>by {first?.authorNickname}</div>
                        </div>
                        <div className="paper-sheet" style={{ padding: 20, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                          <span className="pill pill--blue">Ended as</span>
                          {last?.type === 'draw' && last.assetUrl ? (
                            <div style={{ width: '100%', maxWidth: 420, aspectRatio: '4 / 3', border: '3px solid var(--ink)', borderRadius: 12, overflow: 'hidden', background: '#FFF' }}>
                              <AuthorizedImg src={last.assetUrl} token={token} alt={`Final drawing by ${last.authorNickname}`} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                            </div>
                          ) : (
                            <div style={{ fontFamily: 'var(--font-display)', fontSize: 'clamp(1.6rem, 2.8vw, 2.4rem)', fontWeight: 700, textAlign: 'center' }}>
                              “{last?.text ?? '(Skipped)'}”
                            </div>
                          )}
                          <div style={{ fontWeight: 700, color: 'var(--ink-soft)' }}>by {last?.authorNickname}</div>
                        </div>
                      </div>
                    ) : current ? (
                      <div key={current.entryId} className="anim-paper-in" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, width: '100%' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <AvatarIcon avatarId={current.authorAvatarId} size={44} />
                          <span className="pill pill--yellow" style={{ fontSize: '1rem' }}>
                            {current.type === 'prompt' ? 'Original Phrase' : current.type === 'draw' ? 'Drawing' : 'Guess'} by {current.authorNickname}
                          </span>
                          {current.isRecovery && <span className="pill pill--red">Recovery Link</span>}
                        </div>

                        {current.type === 'draw' && current.assetUrl ? (
                          <div className="tv-reveal-art-frame">
                            <AuthorizedImg
                              src={current.assetUrl}
                              token={token}
                              alt={`Drawing by ${current.authorNickname}`}
                            />
                            <button
                              type="button"
                              className="btn btn--sm"
                              style={{ position: 'absolute', right: 12, bottom: 12 }}
                              onClick={() => setFullscreenUrl(current.assetUrl!)}
                            >
                              Fullscreen
                            </button>
                          </div>
                        ) : (
                          <div className="paper-sheet" style={{ padding: 'clamp(28px, 4vw, 56px)', width: 'min(920px, 90vw)' }}>
                            <div className="tv-reveal-phrase">
                              {current.text ?? 'Skipped'}
                            </div>
                          </div>
                        )}

                        {/* Reaction tally badges */}
                        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
                          {REACTION_META.filter((r) => (current.reactions[r.id] ?? 0) > 0).map((r) => (
                            <span key={r.id} className="pill pill--yellow">
                              {r.symbol} {r.label} ({current.reactions[r.id]})
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {burst && Date.now() - burst.at < 2600 && (
                      <div key={burst.id} className="reaction-burst">
                        {REACTION_META.find((r) => r.id === burst.reaction)?.label ?? 'Love it!'}
                      </div>
                    )}

                    {/* Progressive disclosed timeline thumbnails */}
                    <div className="tv-timeline-strip" aria-label="Revealed steps timeline">
                      {visible.map((entry, idx) => (
                        <div
                          key={entry.entryId}
                          className={`tv-thumb ${idx === curIdx ? 'tv-thumb--active' : ''}`}
                        >
                          <div style={{ fontSize: '0.7rem', fontWeight: 800, color: 'var(--ink-muted)' }}>
                            {idx + 1}. {entry.authorNickname}
                          </div>
                          {entry.type === 'draw' && entry.assetUrl ? (
                            <AuthorizedImg src={entry.assetUrl} token={token} alt={`Step ${idx + 1}`} />
                          ) : (
                            <div style={{ fontSize: '0.75rem', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', minHeight: 54 }}>
                              {entry.text ?? 'Skipped'}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </>
                );
              })()}
            </div>
          ) : (
            <div className="paper-sheet" style={{ padding: 32 }}>This story chain is hidden.</div>
          )}

          {canControl && (
            <div className="tv-host-bar">
              <button type="button" className="btn btn--sm" onClick={() => void act({ type: 'revealPrev' })}>
                Previous
              </button>
              <button id="btn-reveal-next" type="button" className="btn btn--primary" onClick={() => void act({ type: 'revealNext' })}>
                Next Reveal
              </button>
              <button type="button" className="btn btn--sm btn--yellow" onClick={() => void act({ type: 'revealToggleAuto', autoPlay: !pub.reveal!.autoPlay })}>
                {pub.reveal.autoPlay ? 'Stop Auto' : 'Auto Reveal'}
              </button>
              <button type="button" className="btn btn--sm" onClick={() => setConfirmSkipChain(true)}>
                Skip Chain
              </button>
              {pub.reveal.currentChain && (
                <button
                  type="button"
                  className="btn btn--sm btn--danger"
                  onClick={() => {
                    const ch = pub.reveal!.currentChain!;
                    const entry = ch.entries.filter((e) => !e.hidden)[pub.reveal!.viewStepIndex];
                    if (entry) void act({ type: 'revealHide', entryId: entry.entryId, hidden: true });
                  }}
                >
                  Hide Card
                </button>
              )}
              <button type="button" className="btn btn--sm" onClick={() => void act({ type: 'skipAwards' })}>
                To Gallery
              </button>
            </div>
          )}
        </main>
      )}

      {/* --- AWARDS --- */}
      {pub.phase === 'AWARDS' && pub.awards && (
        <main className="tv-reveal-stage" style={{ gap: 20 }}>
          <h1 style={{ color: '#FFF8E8', fontSize: 'clamp(2rem, 4vw, 3rem)' }}>
            Friendly Awards — Vote on Your Phones!
          </h1>
          <div className="tv-progress-grid">
            {AWARD_META.map((cat) => (
              <div key={cat.id} className="paper-sheet" style={{ padding: 24, textAlign: 'center' }}>
                <div style={{ fontFamily: 'var(--font-display)', fontSize: '1.5rem', color: 'var(--red-dark)' }}>
                  {cat.label}
                </div>
                <p style={{ color: 'var(--ink-soft)', margin: '8px 0 14px' }}>{cat.desc}</p>
                <span className="pill pill--blue">
                  {pub.awards!.votedCounts[cat.id]} / {pub.awards!.totalEligibleVoters} votes
                </span>
              </div>
            ))}
          </div>
          {canControl && (
            <div className="tv-host-bar">
              <button type="button" className="btn btn--green btn--lg" onClick={() => void act({ type: 'finishAwards' })}>
                Show Winners & Gallery
              </button>
              <button type="button" className="btn btn--sm" onClick={() => void act({ type: 'skipAwards' })}>
                Skip Awards
              </button>
            </div>
          )}
        </main>
      )}

      {/* --- GALLERY --- */}
      {pub.phase === 'GALLERY' && (
        <main className="tv-reveal-stage" style={{ justifyContent: 'flex-start', paddingTop: 6 }}>
          <h1 style={{ color: '#FFF8E8', fontSize: 'clamp(1.8rem, 3.2vw, 2.5rem)' }}>
            Story Gallery
          </h1>

          {pub.awards?.results && !pub.awards.skipped && (
            <div className="tv-progress-grid" style={{ maxWidth: 1120 }}>
              {AWARD_META.map((cat) => {
                const winners = pub.awards!.results![cat.id];
                if (!winners || winners.length === 0) return null;
                return (
                  <div key={cat.id} className="paper-sheet" style={{ padding: 14, textAlign: 'center' }}>
                    <div className="pill pill--yellow" style={{ marginBottom: 6 }}>{cat.label}</div>
                    {winners.map((w) => (
                      <div key={w.candidateId} style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '1.05rem' }}>
                        {w.authorNickname} ({w.votes} vote{w.votes === 1 ? '' : 's'})
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          )}

          {pub.galleryChains && pub.galleryChains.length > 0 && (() => {
            const safeIdx = Math.min(selectedGalleryIdx, pub.galleryChains.length - 1);
            const chain = pub.galleryChains[safeIdx];
            return (
              <div style={{ width: '100%', maxWidth: 1200, display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
                  {pub.galleryChains.map((c, idx) => (
                    <button
                      key={c.chainId}
                      type="button"
                      className={`btn btn--sm ${idx === safeIdx ? 'btn--yellow' : ''}`}
                      onClick={() => setSelectedGalleryIdx(idx)}
                    >
                      {c.originNickname}’s Story
                    </button>
                  ))}
                  <button
                    type="button"
                    className="btn btn--sm btn--blue"
                    disabled={exporting}
                    onClick={() => void handleDownloadCollage(chain)}
                  >
                    {exporting ? 'Creating Strip...' : 'Download Story Strip'}
                  </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 14 }}>
                  {chain.entries.filter((e) => !e.hidden).map((entry, idx) => (
                    <div key={entry.entryId} className="paper-sheet" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <AvatarIcon avatarId={entry.authorAvatarId} size={32} />
                        <div>
                          <div style={{ fontSize: '0.75rem', fontWeight: 800, color: 'var(--red-dark)' }}>
                            {idx + 1}. {entry.type.toUpperCase()}
                          </div>
                          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '0.95rem' }}>
                            {entry.authorNickname}
                          </div>
                        </div>
                      </div>
                      {entry.type === 'draw' && entry.assetUrl ? (
                        <div style={{ aspectRatio: '4 / 3', background: '#FFF', border: '2px solid var(--ink)', borderRadius: 8, overflow: 'hidden' }}>
                          <AuthorizedImg src={entry.assetUrl} token={token} alt={`${entry.authorNickname}'s drawing`} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                        </div>
                      ) : (
                        <div style={{ fontFamily: 'var(--font-display)', fontSize: '1.1rem', fontWeight: 700, padding: '8px 4px' }}>
                          {entry.text ?? 'Skipped'}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}

          {canControl && (
            <div className="tv-host-bar" style={{ marginTop: 10 }}>
              <button type="button" className="btn btn--green btn--lg" onClick={() => void act({ type: 'playAgain' })}>
                Play Again
              </button>
              <button type="button" className="btn btn--danger" onClick={() => setConfirmEnd(true)}>
                End Room
              </button>
            </div>
          )}
        </main>
      )}

      {/* --- SETTINGS MODAL --- */}
      {settingsOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Game Settings">
          <div className="paper-sheet modal-card">
            <h2 style={{ marginBottom: 14 }}>Game Settings</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label className="label" htmlFor="tv-mode">Mode</label>
                <select
                  id="tv-mode"
                  className="input"
                  value={pub.settings.mode}
                  onChange={(e) => void act({ type: 'updateSettings', settings: { mode: e.target.value as GameMode } })}
                >
                  <option value="full_loop">Full Loop (3–8 players)</option>
                  <option value="extended_loop">Extended Loop (3–4 players, 2 laps)</option>
                  <option value="two_player">Two-Player Pass & Twist</option>
                </select>
              </div>
              <div>
                <label className="label" htmlFor="tv-tempo">Tempo</label>
                <select
                  id="tv-tempo"
                  className="input"
                  value={pub.settings.tempo}
                  onChange={(e) => void act({ type: 'updateSettings', settings: { tempo: e.target.value as TempoId } })}
                >
                  {Object.values(TEMPOS).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label} {t.drawMs ? `(Draw ${t.drawMs / 1000}s / Guess ${t.guessMs! / 1000}s)` : '(No clock)'}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="tv-pack">Prompt Pack</label>
                <select
                  id="tv-pack"
                  className="input"
                  disabled={botsActive}
                  value={botsActive ? 'quickdraw' : pub.settings.promptPack}
                  onChange={(e) => void act({ type: 'updateSettings', settings: { promptPack: e.target.value as PromptPackId } })}
                >
                  {PACK_OPTIONS.map((p) => (
                    <option key={p.id} value={p.id}>{p.label}</option>
                  ))}
                </select>
                {botsActive && (
                  <p style={{ margin: '4px 0 0', fontSize: '0.8rem', color: 'var(--ink-muted)' }}>
                    Locked to Quick, Draw! &amp; Combos while bots are enabled.
                  </p>
                )}
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, cursor: canUseBots ? 'pointer' : 'not-allowed', opacity: canUseBots ? 1 : 0.6 }}>
                <input
                  type="checkbox"
                  disabled={!canUseBots && !pub.settings.fillWithBots}
                  checked={Boolean(pub.settings.fillWithBots)}
                  onChange={(e) => void act({ type: 'updateSettings', settings: { fillWithBots: e.target.checked } })}
                />
                Fill to 6 players with AI bots (2–4 players)
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, cursor: botsActive ? 'not-allowed' : 'pointer', opacity: botsActive ? 0.55 : 1 }}>
                <input
                  type="checkbox"
                  disabled={botsActive}
                  checked={botsActive ? false : pub.settings.allowCustomStarters}
                  onChange={(e) => void act({ type: 'updateSettings', settings: { allowCustomStarters: e.target.checked } })}
                />
                Allow players to write custom starter phrases
              </label>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn btn--primary" onClick={() => setSettingsOpen(false)}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {fullscreenUrl && (
        <div className="fullscreen-art" onClick={() => setFullscreenUrl(null)}>
          <AuthorizedImg src={fullscreenUrl} token={token} alt="Fullscreen drawing" />
          <button type="button" className="btn btn--yellow" onClick={() => setFullscreenUrl(null)}>
            Close
          </button>
        </div>
      )}

      <ConfirmModal
        open={confirmEnd}
        title="End this room?"
        body="This immediately closes the game and deletes all drawings and stories for this room."
        confirmLabel="End Room"
        danger
        onConfirm={() => void handleEndRoom()}
        onCancel={() => setConfirmEnd(false)}
      />

      <ConfirmModal
        open={confirmSkipChain}
        title="Skip the rest of this story?"
        body="This jumps ahead to the next story chain."
        confirmLabel="Skip Chain"
        onConfirm={() => {
          setConfirmSkipChain(false);
          void act({ type: 'revealSkipChain' });
        }}
        onCancel={() => setConfirmSkipChain(false)}
      />

      <ConfirmModal
        open={confirmFinishStep}
        title="Finish this step now?"
        body="Anyone who hasn’t locked in will use their latest saved draft or get skipped."
        confirmLabel="Finish Step"
        onConfirm={() => {
          setConfirmFinishStep(false);
          void act({ type: 'finishStep' });
        }}
        onCancel={() => setConfirmFinishStep(false)}
      />

      <ConfirmModal
        open={Boolean(confirmKick)}
        title={`Remove ${confirmKick?.nickname ?? 'player'}?`}
        body="They will be disconnected from the room and cannot act again with their old link."
        confirmLabel="Remove"
        danger
        onConfirm={() => {
          if (confirmKick) void act({ type: 'kick', seatId: confirmKick.seatId });
          setConfirmKick(null);
        }}
        onCancel={() => setConfirmKick(null)}
      />

      {rejoinLinkModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Rejoin link">
          <div className="paper-sheet modal-card" style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
            <h2>Rejoin Link for {rejoinLinkModal.nickname}</h2>
            <p style={{ margin: 0, color: 'var(--ink-soft)', fontSize: '0.92rem' }}>
              Have {rejoinLinkModal.nickname} scan this QR code or open the link below to jump straight back into their seat.
            </p>
            <div className="tv-qr-frame" style={{ maxWidth: 220 }}>
              <img
                src={`/api/qr?text=${encodeURIComponent(rejoinLinkModal.url)}`}
                alt={`Rejoin QR code for ${rejoinLinkModal.nickname}`}
              />
            </div>
            <div
              className="selectable-copy"
              style={{
                width: '100%',
                fontSize: '0.78rem',
                background: 'var(--paper-deep)',
                padding: '8px 10px',
                borderRadius: 8,
                wordBreak: 'break-all',
              }}
            >
              {rejoinLinkModal.url}
            </div>
            <div className="modal-actions" style={{ justifyContent: 'center', width: '100%' }}>
              <button
                type="button"
                className="btn btn--blue"
                onClick={() => void copyText(rejoinLinkModal.url, 'Rejoin link')}
              >
                Copy Link
              </button>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => setRejoinLinkModal(null)}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
