import React, { useEffect, useRef, useState } from 'react';
import { AVATARS } from '@shared/avatars';
import { AWARD_META, MAX_GUESS_LENGTH, MAX_NICKNAME_LENGTH, REACTION_META } from '@shared/constants';
import type { AvatarId, AwardCategory, DrawingOp, PlayerSnapshot } from '@shared/types';
import {
  clearLastPlayerSession,
  clearSessionCred,
  fetchAuthorizedAssetBlob,
  joinRoom,
  loadSessionCred,
  lookupRoomByCode,
  pollReclaimStatus,
  rejoinRoom,
  requestSeatReclaim,
  saveDraft,
  saveLastPlayerSession,
  saveSessionCred,
  sendRoomAction,
  type ApiError,
  type RejoinableSeat,
} from '../api';
import { AvatarIcon } from '../components/art/AvatarIcon';
import { DoodleLogoLight } from '../components/art/DoodleLogo';
import { AuthorizedImg } from '../components/AuthorizedImg';
import { ConfirmModal } from '../components/ConfirmModal';
import { WaitingFactCard } from '../components/WaitingFactCard';
import { DrawingStudio, type StudioExport } from '../components/studio/DrawingStudio';
import { ZoomableArt } from '../components/ZoomableArt';
import { useRoomSocket } from '../hooks/useRoomSocket';
import { formatSeconds, useServerCountdown } from '../hooks/useServerCountdown';
import { generateChainCollageBlob, triggerBlobDownload } from '../utils/collageExport';
import { attachGameSurfaceGuards } from '../utils/touchGuard';

interface PendingReclaimState {
  code: string;
  roomId: string;
  requestId: string;
  nickname: string;
  avatarId: AvatarId;
}

export const PhoneView: React.FC<{
  initialCode?: string;
  onNavigate: (path: string) => void;
  onToast: (msg: string, isError?: boolean) => void;
}> = ({ initialCode = '', onNavigate, onToast }) => {
  const [codeInput, setCodeInput] = useState(initialCode.toUpperCase());
  const [nickname, setNickname] = useState('');
  const [avatarId, setAvatarId] = useState<AvatarId>('crayon');
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  const [roomId, setRoomId] = useState<string | null>(null);
  const [roomCode, setRoomCode] = useState<string | null>(initialCode ? initialCode.toUpperCase() : null);
  const [seatToken, setSeatToken] = useState<string | null>(null);
  const [initialOps, setInitialOps] = useState<DrawingOp[] | undefined>(undefined);

  // Resilient rejoin / seat reclaim state
  const [rejoinStatus, setRejoinStatus] = useState<'idle' | 'rejoining' | 'error'>('idle');
  const [rejoinErrorMsg, setRejoinErrorMsg] = useState<string | null>(null);
  const [rejoinAttempt, setRejoinAttempt] = useState(0);
  const [rejoinableSeats, setRejoinableSeats] = useState<RejoinableSeat[]>([]);
  const [lookupTick, setLookupTick] = useState(0);
  const [requestingSeatId, setRequestingSeatId] = useState<string | null>(null);
  const [pendingReclaim, setPendingReclaim] = useState<PendingReclaimState | null>(null);
  const skipAutoRejoinRef = useRef(false);

  // Prompt & Guess local input state (stable across WS snapshots!)
  const [customPhrase, setCustomPhrase] = useState('');
  const [guessText, setGuessText] = useState('');
  const [confirmBlankGuess, setConfirmBlankGuess] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [hostMenuOpen, setHostMenuOpen] = useState(false);
  const guessInputRef = useRef<HTMLInputElement | null>(null);
  const guessDraftTimerRef = useRef<number | null>(null);
  const lastStepKeyRef = useRef<string>('');
  const lookupSeqRef = useRef(0);

  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!rootEl) return;
    return attachGameSurfaceGuards(rootEl);
  }, [rootEl]);

  const conn = useRoomSocket<PlayerSnapshot>(roomId, seatToken);
  const snap = conn.snapshot;
  const pub = snap?.public;
  const mySeat = snap?.mySeat;
  const assignment = snap?.assignment;

  // Auto-rejoin via #rejoin=<token> URL hash OR stored localStorage seat credential
  useEffect(() => {
    const c = initialCode.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!c || c.length !== 6) return;
    if (skipAutoRejoinRef.current) return;

    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const hashToken = hashParams.get('rejoin');
    let alive = true;

    const applyRejoinSuccess = (
      rid: string,
      tok: string,
      res: { snapshot: unknown; draft: { ops?: DrawingOp[]; text?: string } | null }
    ) => {
      const playerSnap = res.snapshot as PlayerSnapshot;
      saveSessionCred(`player:${c}`, {
        roomId: rid,
        seatId: playerSnap.mySeat.seatId,
        seatToken: tok,
      });
      saveLastPlayerSession({
        code: c,
        roomId: rid,
        seatId: playerSnap.mySeat.seatId,
        nickname: playerSnap.mySeat.nickname,
      });
      if (res.draft?.ops) setInitialOps(res.draft.ops);
      if (res.draft?.text) setGuessText(res.draft.text);
      conn.setSnapshot(playerSnap);
      setRoomId(rid);
      setRoomCode(c);
      setSeatToken(tok);
      setRejoinStatus('idle');
      setRejoinErrorMsg(null);
      setJoinError(null);
    };

    const run = async () => {
      if (hashToken) {
        setRejoinStatus('rejoining');
        setRejoinErrorMsg(null);
        // Strip secret token from address bar immediately
        window.history.replaceState(null, '', `/play/${c}`);
        try {
          const info = await lookupRoomByCode(c);
          if (!alive) return;
          if (!info.exists || !info.roomId) {
            setRejoinStatus('idle');
            setJoinError('That room has ended or could not be found.');
            return;
          }
          // Persist token before calling rejoin so a transient timeout can be retried
          saveSessionCred(`player:${c}`, { roomId: info.roomId, seatToken: hashToken });
          const res = await rejoinRoom(info.roomId, hashToken);
          if (!alive) return;
          applyRejoinSuccess(info.roomId, hashToken, res);
          onToast(`Welcome back, ${(res.snapshot as PlayerSnapshot).mySeat.nickname}!`);
        } catch (err) {
          if (!alive) return;
          const status = (err as ApiError)?.status;
          if (status === 401 || status === 403 || status === 404) {
            clearSessionCred(`player:${c}`);
            clearLastPlayerSession(c);
            setRejoinStatus('idle');
            setJoinError('That rejoin link expired or was replaced. Ask the host for a new link or reclaim your seat below.');
            setLookupTick((n) => n + 1);
          } else {
            setRejoinStatus('error');
            setRejoinErrorMsg(err instanceof Error ? err.message : 'Connection timed out while rejoining.');
          }
        }
        return;
      }

      const saved = loadSessionCred(`player:${c}`);
      if (!saved?.roomId || !saved?.seatToken) return;

      setRejoinStatus('rejoining');
      setRejoinErrorMsg(null);
      try {
        const res = await rejoinRoom(saved.roomId, saved.seatToken);
        if (!alive) return;
        applyRejoinSuccess(saved.roomId, saved.seatToken, res);
      } catch (err) {
        if (!alive) return;
        const status = (err as ApiError)?.status;
        if (status === 401 || status === 403 || status === 404) {
          clearSessionCred(`player:${c}`);
          clearLastPlayerSession(c);
          setRejoinStatus('idle');
          setJoinError('Your previous seat link expired. Tap your name below to reclaim your seat, or join again.');
          setLookupTick((n) => n + 1);
        } else {
          // Keep stored credential on transient timeout/network/5xx so user can retry!
          setRejoinStatus('error');
          setRejoinErrorMsg(err instanceof Error ? err.message : 'Could not reconnect right now.');
        }
      }
    };

    void run();
    return () => {
      alive = false;
    };
  }, [initialCode, rejoinAttempt]);

  // Look up reclaimable seats whenever a 6-character code is entered on the Join form
  useEffect(() => {
    if (roomId || seatToken || rejoinStatus !== 'idle' || pendingReclaim) return;
    const cleanCode = codeInput.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleanCode.length !== 6) {
      setRejoinableSeats([]);
      return;
    }
    const seq = ++lookupSeqRef.current;
    let alive = true;
    const timer = window.setTimeout(() => {
      lookupRoomByCode(cleanCode)
        .then((info) => {
          if (!alive || seq !== lookupSeqRef.current) return;
          if (info.exists && info.rejoinableSeats) {
            setRejoinableSeats(info.rejoinableSeats);
          } else {
            setRejoinableSeats([]);
          }
        })
        .catch(() => {
          // Ignore transient lookup error while typing
        });
    }, 220);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [codeInput, roomId, seatToken, rejoinStatus, pendingReclaim, lookupTick]);

  // Poll host approval status for pending seat reclaim request
  useEffect(() => {
    if (!pendingReclaim) return;
    let alive = true;
    const poll = async () => {
      try {
        const res = await pollReclaimStatus(pendingReclaim.roomId, pendingReclaim.requestId);
        if (!alive) return;
        if (res.status === 'approved' && res.seatToken && res.snapshot) {
          const playerSnap = res.snapshot;
          const sid = res.seatId ?? playerSnap.mySeat.seatId;
          saveSessionCred(`player:${pendingReclaim.code}`, {
            roomId: pendingReclaim.roomId,
            seatId: sid,
            seatToken: res.seatToken,
          });
          saveLastPlayerSession({
            code: pendingReclaim.code,
            roomId: pendingReclaim.roomId,
            seatId: sid,
            nickname: playerSnap.mySeat.nickname,
          });
          if (res.draft?.ops) setInitialOps(res.draft.ops);
          if (res.draft?.text) setGuessText(res.draft.text);
          conn.setSnapshot(playerSnap);
          setRoomId(pendingReclaim.roomId);
          setRoomCode(pendingReclaim.code);
          setSeatToken(res.seatToken);
          setPendingReclaim(null);
          window.history.replaceState(null, '', `/play/${pendingReclaim.code}`);
          onToast(`Welcome back, ${playerSnap.mySeat.nickname}!`);
        } else if (res.status === 'denied') {
          setPendingReclaim(null);
          setJoinError('Rejoin request was declined or expired. Try again or join as a new player.');
          setLookupTick((n) => n + 1);
        }
      } catch {
        // Keep polling across transient timeouts
      }
    };
    const interval = window.setInterval(() => void poll(), 1500);
    return () => {
      alive = false;
      clearInterval(interval);
    };
  }, [pendingReclaim]);

  const countdown = useServerCountdown(
    pub?.deadlineAt ?? null,
    pub?.paused ?? false,
    pub?.pausedRemainingMs ?? null,
    conn.serverOffsetMs
  );

  // Reset per-step input only when roundId or step truly changes (preserves caret/focus on WS updates!)
  useEffect(() => {
    if (!assignment) return;
    const key = `${assignment.roundId}:${assignment.step}:${assignment.type}`;
    if (key !== lastStepKeyRef.current) {
      lastStepKeyRef.current = key;
      setCustomPhrase('');
      if (assignment.type === 'guess') {
        setGuessText('');
      }
    }
  }, [assignment?.roundId, assignment?.step, assignment?.type]);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (joining) return;
    setJoinError(null);
    const cleanCode = codeInput.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleanCode.length !== 6) {
      setJoinError('Enter the 6-character code shown on the TV.');
      return;
    }
    if (!nickname.trim()) {
      setJoinError('Enter your nickname to join.');
      return;
    }
    setJoining(true);
    try {
      const res = await joinRoom(cleanCode, nickname.trim(), avatarId);
      saveSessionCred(`player:${cleanCode}`, {
        roomId: res.roomId,
        seatId: res.seatId,
        seatToken: res.seatToken,
      });
      saveLastPlayerSession({
        code: cleanCode,
        roomId: res.roomId,
        seatId: res.seatId,
        nickname: res.snapshot.mySeat.nickname,
      });
      setRoomId(res.roomId);
      setRoomCode(cleanCode);
      setSeatToken(res.seatToken);
      conn.setSnapshot(res.snapshot);
      window.history.replaceState(null, '', `/play/${cleanCode}`);
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : 'Could not join room.');
    } finally {
      setJoining(false);
    }
  };

  const handleRequestReclaim = async (seat: RejoinableSeat) => {
    const cleanCode = codeInput.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleanCode.length !== 6 || requestingSeatId) return;
    setJoinError(null);
    setRequestingSeatId(seat.seatId);
    try {
      const res = await requestSeatReclaim(cleanCode, seat.seatId);
      setPendingReclaim({
        code: cleanCode,
        roomId: res.roomId,
        requestId: res.requestId,
        nickname: res.nickname,
        avatarId: res.avatarId,
      });
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : 'Could not request rejoin.');
      setLookupTick((n) => n + 1);
    } finally {
      setRequestingSeatId(null);
    }
  };

  const act = async (action: Record<string, unknown>, onOk?: () => void) => {
    if (!roomId || !seatToken) return;
    try {
      const res = await sendRoomAction<PlayerSnapshot>(roomId, seatToken, action);
      conn.setSnapshot(res.snapshot);
      onOk?.();
    } catch (e) {
      onToast(e instanceof Error ? e.message : 'Action failed.', true);
    }
  };

  const handleLeave = async () => {
    setConfirmLeave(false);
    await act({ type: 'leave' }, () => {
      if (roomCode) {
        clearSessionCred(`player:${roomCode}`);
        clearLastPlayerSession(roomCode);
      }
      onNavigate('/');
    });
  };

  const handleGuessChange = (val: string) => {
    setGuessText(val);
    if (!roomId || !seatToken || !assignment) return;
    if (guessDraftTimerRef.current !== null) clearTimeout(guessDraftTimerRef.current);
    guessDraftTimerRef.current = window.setTimeout(() => {
      void saveDraft(roomId, seatToken, {
        roundId: assignment.roundId,
        step: assignment.step,
        type: 'guess',
        text: val,
      }).catch(() => {});
    }, 800);
  };

  const submitGuess = async (explicitBlank = false) => {
    if (!assignment) return;
    const clean = guessText.trim();
    if (!clean && !explicitBlank) {
      setConfirmBlankGuess(true);
      return;
    }
    await act({
      type: 'submitGuess',
      roundId: assignment.roundId,
      step: assignment.step,
      text: clean,
      explicitBlank,
    });
  };

  const submitDrawing = async (exp: StudioExport) => {
    if (!assignment) return;
    await act({
      type: 'submitDraw',
      roundId: assignment.roundId,
      step: assignment.step,
      imageBase64: exp.hasInk ? exp.base64 : undefined,
      imageMime: exp.mime,
      explicitBlank: !exp.hasInk,
    });
  };

  const handleSaveOwnDrawing = async (assetUrl: string, step: number) => {
    if (!seatToken) return;
    try {
      const blob = await fetchAuthorizedAssetBlob(assetUrl, seatToken);
      const ext = blob.type === 'image/webp' ? 'webp' : 'png';
      triggerBlobDownload(blob, `doodle-loop-my-drawing-step-${step}.${ext}`);
      onToast('Drawing downloaded!');
    } catch {
      onToast('Could not download drawing.', true);
    }
  };

  // --- KICKED / CLOSED ---
  if (conn.kicked || conn.closed) {
    return (
      <main className="landing-shell">
        <div className="paper-sheet landing-card">
          <h1 style={{ fontSize: '1.8rem', marginBottom: 10 }}>
            {conn.kicked ? 'Session Disconnected' : 'Room Ended'}
          </h1>
          <p style={{ color: 'var(--ink-soft)', marginBottom: 18 }}>
            {conn.kicked
              ? 'Your seat link was replaced, removed, or signed out.'
              : 'Thanks for playing Doodle Loop!'}
          </p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            {conn.kicked && roomCode && (
              <button
                type="button"
                className="btn btn--green"
                onClick={() => {
                  clearSessionCred(`player:${roomCode}`);
                  clearLastPlayerSession(roomCode);
                  window.location.assign(`/play/${roomCode}`);
                }}
              >
                Rejoin Room {roomCode}
              </button>
            )}
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => {
                if (roomCode) {
                  clearSessionCred(`player:${roomCode}`);
                  clearLastPlayerSession(roomCode);
                }
                onNavigate('/');
              }}
            >
              Back to Home
            </button>
          </div>
        </div>
      </main>
    );
  }

  // --- RECONNECTING / REJOINING EXISTING CREDENTIAL ---
  if (!roomId || !seatToken || !pub || !mySeat) {
    const cleanCode = codeInput.toUpperCase().replace(/[^A-Z0-9]/g, '');

    if (rejoinStatus === 'rejoining') {
      return (
        <main className="phone-shell" style={{ justifyContent: 'center', maxWidth: 480 }}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 6 }}>
            <DoodleLogoLight size="sm" />
          </div>
          <div className="paper-sheet anim-paper-in" style={{ padding: 28, textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 12 }}>
            <h1 style={{ fontSize: '1.6rem' }}>Reconnecting to Room {cleanCode || initialCode.toUpperCase()}...</h1>
            <p style={{ color: 'var(--ink-soft)', margin: 0 }}>
              Restoring your seat and latest drawing.
            </p>
          </div>
        </main>
      );
    }

    if (rejoinStatus === 'error') {
      return (
        <main className="phone-shell" style={{ justifyContent: 'center', maxWidth: 480 }}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 6 }}>
            <DoodleLogoLight size="sm" />
          </div>
          <div className="paper-sheet anim-paper-in" style={{ padding: 24, textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 14 }}>
            <h1 style={{ fontSize: '1.55rem' }}>Couldn’t Reconnect Yet</h1>
            <div role="alert" className="pill pill--red" style={{ borderRadius: 12, padding: '10px 12px', justifyContent: 'center' }}>
              {rejoinErrorMsg ?? 'Temporary connection hiccup.'}
            </div>
            <button
              id="btn-retry-rejoin"
              type="button"
              className="btn btn--green btn--lg"
              onClick={() => setRejoinAttempt((n) => n + 1)}
            >
              Retry Rejoin
            </button>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                skipAutoRejoinRef.current = true;
                if (cleanCode.length === 6) {
                  clearSessionCred(`player:${cleanCode}`);
                  clearLastPlayerSession(cleanCode);
                }
                setRejoinStatus('idle');
                setRejoinErrorMsg(null);
                setLookupTick((n) => n + 1);
              }}
            >
              Join as New Player / Reclaim Seat
            </button>
            <button type="button" className="btn btn--sm" onClick={() => onNavigate('/')}>
              Back Home
            </button>
          </div>
        </main>
      );
    }

    if (pendingReclaim) {
      return (
        <main className="phone-shell" style={{ justifyContent: 'center', maxWidth: 480 }}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 6 }}>
            <DoodleLogoLight size="sm" />
          </div>
          <div className="paper-sheet anim-paper-in" style={{ padding: 24, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
            <AvatarIcon avatarId={pendingReclaim.avatarId} size={76} />
            <h1 style={{ fontSize: '1.55rem' }}>Waiting to rejoin as {pendingReclaim.nickname}</h1>
            <span className="pill pill--yellow">Waiting for approval...</span>
            <p style={{ color: 'var(--ink-soft)', margin: 0 }}>
              Ask the TV host or room captain to tap <strong>Approve</strong> on their screen.
            </p>
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => setPendingReclaim(null)}
            >
              Cancel
            </button>
          </div>
        </main>
      );
    }

    return (
      <main className="phone-shell" style={{ justifyContent: 'center', maxWidth: 480 }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 6 }}>
          <DoodleLogoLight size="sm" />
        </div>
        <form className="paper-sheet anim-paper-in" style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }} onSubmit={(e) => void handleJoin(e)}>
          <h1 style={{ fontSize: '1.65rem', textAlign: 'center' }}>Join a Room</h1>

          <div>
            <label className="label" htmlFor="join-code">Room Code</label>
            <input
              id="join-code"
              className="input editable-field"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6))}
              placeholder="e.g. K7P4WM"
              autoCapitalize="characters"
              autoComplete="off"
              inputMode="text"
              style={{ textAlign: 'center', fontSize: '1.4rem', letterSpacing: '0.2em', fontFamily: 'var(--font-display)' }}
            />
          </div>

          {rejoinableSeats.length > 0 && (
            <section
              style={{
                background: 'var(--yellow-soft, #FFF5CC)',
                border: '2px solid var(--ink)',
                borderRadius: 'var(--r-md)',
                padding: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <strong style={{ fontSize: '0.92rem' }}>Disconnected? Reclaim your seat:</strong>
                <button
                  type="button"
                  className="btn btn--sm"
                  style={{ padding: '2px 8px', fontSize: '0.75rem' }}
                  onClick={() => setLookupTick((n) => n + 1)}
                >
                  Refresh
                </button>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {rejoinableSeats.map((seat) => (
                  <button
                    key={seat.seatId}
                    type="button"
                    className="btn btn--yellow"
                    style={{ justifyContent: 'flex-start', gap: 10, padding: '8px 12px' }}
                    disabled={requestingSeatId !== null}
                    onClick={() => void handleRequestReclaim(seat)}
                  >
                    <AvatarIcon avatarId={seat.avatarId} size={32} />
                    <span>
                      {requestingSeatId === seat.seatId
                        ? `Requesting ${seat.nickname}...`
                        : `Rejoin as ${seat.nickname}`}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          <div>
            <label className="label" htmlFor="join-nickname">Your Nickname</label>
            <input
              id="join-nickname"
              className="input editable-field"
              value={nickname}
              onChange={(e) => setNickname(e.target.value.slice(0, MAX_NICKNAME_LENGTH))}
              placeholder="e.g. Sam"
              maxLength={MAX_NICKNAME_LENGTH}
              autoComplete="nickname"
            />
          </div>

          <div>
            <span className="label">Pick Your Doodle Pal</span>
            <div className="avatar-grid" role="radiogroup" aria-label="Choose avatar">
              {AVATARS.map((av) => {
                const selected = avatarId === av.id;
                return (
                  <button
                    key={av.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={av.name}
                    className={`avatar-pick ${selected ? 'avatar-pick--selected' : ''}`}
                    onClick={() => setAvatarId(av.id)}
                  >
                    <AvatarIcon avatarId={av.id} size={40} />
                    <span>{av.name.split(' ')[0]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {joinError && (
            <div role="alert" className="pill pill--red" style={{ borderRadius: 12, padding: '8px 12px', justifyContent: 'center', textAlign: 'center' }}>
              {joinError}
            </div>
          )}

          <button id="btn-submit-join" type="submit" className="btn btn--primary btn--lg" disabled={joining}>
            {joining ? 'Joining...' : 'Join Game'}
          </button>

          <button type="button" className="btn btn--sm" onClick={() => onNavigate('/')}>
            Back
          </button>
        </form>
      </main>
    );
  }

  const isDrawPhase = pub.phase === 'DRAW' && assignment && !assignment.submitted && !snap.waitingForNextGame;

  return (
    <div ref={setRootEl} className={`phone-shell game-surface ${isDrawPhase ? 'phone-shell--draw' : ''}`}>
      {/* Minimal header during DRAW so artboard gets maximum height */}
      <header className="phone-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <AvatarIcon avatarId={mySeat.avatarId} size={34} />
          <span
            style={{
              fontFamily: 'var(--font-display)',
              fontWeight: 700,
              color: '#FFF8E8',
              fontSize: '0.95rem',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {mySeat.nickname}
          </span>
          {conn.reconnecting && (
            <span className="pill pill--red" style={{ fontSize: '0.7rem' }}>Reconnecting...</span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {snap.canControl && (
            <button type="button" className="btn btn--ghost btn--sm" style={{ padding: '4px 10px' }} onClick={() => setHostMenuOpen(true)}>
              Host{(pub.reclaimRequests?.length ?? 0) > 0 ? ` (${pub.reclaimRequests.length})` : ''}
            </button>
          )}
          <button type="button" className="btn btn--ghost btn--sm" style={{ padding: '4px 10px' }} onClick={() => setConfirmLeave(true)}>
            Leave
          </button>
        </div>
      </header>

      {/* --- WAITING FOR NEXT GAME (Mid-round joiner — zero secrets!) --- */}
      {snap.waitingForNextGame && (
        <main className="paper-sheet" style={{ padding: 24, textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h1 style={{ fontSize: '1.6rem' }}>You’re in for next game!</h1>
          <p style={{ color: 'var(--ink-soft)', margin: 0 }}>
            A round is already underway in room <strong>{pub.code}</strong>. You’ll jump right in when the next game starts.
          </p>
          <WaitingFactCard />
        </main>
      )}

      {/* --- LOBBY --- */}
      {!snap.waitingForNextGame && pub.phase === 'LOBBY' && (
        <main className="paper-sheet anim-paper-in" style={{ padding: 24, textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
          <span className="pill pill--green">You’re in! · Room {pub.code}</span>
          <AvatarIcon avatarId={mySeat.avatarId} size={84} />
          <h1 style={{ fontSize: '1.8rem' }}>{mySeat.nickname}</h1>
          {mySeat.isCaptain && (
            <span className="pill pill--yellow">You’re the room captain</span>
          )}
          <p style={{ color: 'var(--ink-soft)', margin: 0 }}>
            {(() => {
              const active = pub.seats.filter((s) => !s.left && !s.kicked);
              const bots = active.filter((s) => s.isBot).length;
              const humans = active.length - bots;
              return bots > 0
                ? `${humans} humans + ${bots} Quick, Draw! bots (${active.length} total). Watch the TV screen to begin!`
                : `${pub.activePlayerCount} / 8 players in the room. Watch the TV screen to begin!`;
            })()}
          </p>
          <button
            type="button"
            className={`btn btn--lg ${mySeat.ready ? 'btn--green' : 'btn--yellow'}`}
            style={{ width: '100%' }}
            onClick={() => void act({ type: 'ready', ready: !mySeat.ready })}
          >
            {mySeat.ready ? 'Ready! (Tap to Undo)' : 'I’m Ready!'}
          </button>
          {snap.canControl && pub.activePlayerCount >= 2 && (
            <button
              type="button"
              className="btn btn--primary btn--lg"
              style={{ width: '100%' }}
              onClick={() => void act({ type: 'start' })}
            >
              Start Game
            </button>
          )}
        </main>
      )}

      {/* --- INTERSTITIAL --- */}
      {!snap.waitingForNextGame && pub.phase === 'INTERSTITIAL' && (
        <main className="paper-sheet anim-paper-in" style={{ padding: 36, textAlign: 'center' }}>
          <h1 style={{ fontSize: '2.2rem', color: 'var(--red)' }}>
            {pub.step === 1 ? 'Time to draw!' : 'Pass it on!'}
          </h1>
          <p style={{ fontWeight: 700, color: 'var(--ink-soft)' }}>
            {pub.step === 1
              ? 'Draw your own secret clue!'
              : `Get ready to ${pub.interstitialNextPhase === 'DRAW' ? 'draw!' : 'guess!'}`}
          </p>
        </main>
      )}

      {/* --- CHOOSE STARTER PHRASE --- */}
      {!snap.waitingForNextGame && pub.phase === 'CHOOSE' && assignment && !assignment.submitted && (
        <main className="paper-sheet anim-paper-in" style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <h1 style={{ fontSize: '1.35rem' }}>Choose your secret phrase</h1>
            <span className={`timer-badge ${countdown.urgent ? 'timer-badge--urgent' : ''}`}>
              {pub.paused ? 'PAUSED' : formatSeconds(countdown.remainingSec)}
            </span>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {(assignment.promptChoices ?? []).map((choice) => (
              <button
                key={choice.id}
                type="button"
                className="btn btn--yellow"
                style={{
                  whiteSpace: 'normal',
                  textAlign: 'left',
                  justifyContent: 'flex-start',
                  padding: '14px 16px',
                  borderRadius: 'var(--r-md)',
                  lineHeight: 1.25,
                }}
                disabled={pub.paused}
                onClick={() =>
                  void act({
                    type: 'submitPrompt',
                    roundId: assignment.roundId,
                    step: 0,
                    promptId: choice.id,
                  })
                }
              >
                {choice.text}
              </button>
            ))}
          </div>

          {!assignment.rerollUsed && (
            <button
              type="button"
              className="btn btn--sm"
              disabled={pub.paused}
              onClick={() => void act({ type: 'reroll' })}
            >
              Reroll Choices (1 left)
            </button>
          )}

          {assignment.allowCustomStarters && (
            <form
              style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 10, borderTop: '2px dashed var(--paper-deep)' }}
              onSubmit={(e) => {
                e.preventDefault();
                if (!customPhrase.trim()) return;
                void act({
                  type: 'submitPrompt',
                  roundId: assignment.roundId,
                  step: 0,
                  customText: customPhrase.trim(),
                });
              }}
            >
              <label className="label" htmlFor="custom-phrase">Or write your own:</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  id="custom-phrase"
                  className="input editable-field"
                  value={customPhrase}
                  maxLength={MAX_GUESS_LENGTH}
                  onChange={(e) => setCustomPhrase(e.target.value)}
                  placeholder="Write your own phrase"
                />
                <button type="submit" className="btn btn--primary" disabled={!customPhrase.trim() || pub.paused}>
                  Use
                </button>
              </div>
            </form>
          )}
        </main>
      )}

      {/* --- DRAW --- */}
      {isDrawPhase && (
        <DrawingStudio
          promptLabel={assignment.step === 1 ? 'Draw your clue:' : 'Draw this:'}
          promptText={assignment.promptText ?? ''}
          promptIsRecovery={assignment.promptIsRecovery}
          timerText={formatSeconds(countdown.remainingSec)}
          timerUrgent={countdown.urgent}
          paused={pub.paused}
          storageKey={`dl-draft:${roomId}:${mySeat.seatId}:${assignment.roundId}:${assignment.step}`}
          initialOps={initialOps}
          onSaveDraft={async (payload) => {
            if (!roomId || !seatToken) return;
            await saveDraft(roomId, seatToken, {
              roundId: assignment.roundId,
              step: assignment.step,
              type: 'draw',
              ops: payload.ops,
              imageBase64: payload.imageBase64,
              imageMime: payload.imageMime,
            });
          }}
          onDone={submitDrawing}
          doneLabel="Done"
        />
      )}

      {/* --- GUESS --- */}
      {!snap.waitingForNextGame && pub.phase === 'GUESS' && assignment && !assignment.submitted && (
        <main className="paper-sheet anim-paper-in" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <h1 style={{ fontSize: '1.25rem' }}>What does this drawing show?</h1>
            <span className={`timer-badge ${countdown.urgent ? 'timer-badge--urgent' : ''}`}>
              {pub.paused ? 'PAUSED' : formatSeconds(countdown.remainingSec)}
            </span>
          </div>

          {assignment.receivedIsRecovery && (
            <span className="pill pill--yellow" style={{ alignSelf: 'flex-start' }}>
              Bonus sketch (previous turn skipped)
            </span>
          )}

          <ZoomableArt
            assetUrl={assignment.receivedAssetUrl}
            token={seatToken}
            alt="Drawing to guess"
          />

          <form
            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
            onSubmit={(e) => {
              e.preventDefault();
              void submitGuess(false);
            }}
          >
            <label className="label" htmlFor="guess-input">Your guess:</label>
            <input
              ref={guessInputRef}
              id="guess-input"
              className="input editable-field"
              value={guessText}
              maxLength={MAX_GUESS_LENGTH}
              disabled={pub.paused}
              onChange={(e) => handleGuessChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.nativeEvent as KeyboardEvent).isComposing) {
                  e.preventDefault();
                }
              }}
              placeholder="Write what you think this shows."
              enterKeyHint="send"
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '0.8rem', color: 'var(--ink-muted)' }}>
                {guessText.length}/{MAX_GUESS_LENGTH}
              </span>
              <button type="submit" className="btn btn--primary" disabled={pub.paused}>
                Pass Guess
              </button>
            </div>
          </form>
        </main>
      )}

      {/* --- SUBMITTED / WAITING --- */}
      {!snap.waitingForNextGame &&
        (pub.phase === 'CHOOSE' || pub.phase === 'DRAW' || pub.phase === 'GUESS') &&
        assignment?.submitted && (
          <main className="paper-sheet anim-paper-in" style={{ padding: 20, textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 14 }}>
            <h1 style={{ fontSize: '1.75rem', color: 'var(--green-dark)' }}>
              {pub.phase === 'CHOOSE' ? 'Clue locked in!' : 'Passed along!'}
            </h1>
            <p style={{ margin: 0, fontWeight: 700, color: 'var(--ink-soft)' }}>
              Done! {pub.readyCount} of {pub.activePlayerCount} ready
            </p>
            <WaitingFactCard />
          </main>
        )}

      {/* --- REVEAL (synchronized reactions only — zero spoilers!) --- */}
      {!snap.waitingForNextGame && pub.phase === 'REVEAL' && pub.reveal && (
        <main className="paper-sheet anim-paper-in" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontFamily: 'var(--font-display)', fontSize: '1.15rem', textAlign: 'center' }}>
            Watch the TV! Story {pub.reveal.viewChainIndex + 1} of {pub.reveal.totalChains}
          </div>
          {(() => {
            const chain = pub.reveal.currentChain;
            const visible = chain ? chain.entries.filter((e) => !e.hidden) : [];
            const cur = visible[Math.min(pub.reveal.viewStepIndex, Math.max(0, visible.length - 1))];
            if (!cur) {
              return <div style={{ textAlign: 'center', color: 'var(--ink-soft)' }}>Waiting for next story...</div>;
            }
            return (
              <>
                <div style={{ textAlign: 'center' }}>
                  <span className="pill pill--yellow">
                    {cur.type.toUpperCase()} by {cur.authorNickname}
                  </span>
                </div>
                {cur.type === 'draw' && cur.assetUrl ? (
                  <div style={{ aspectRatio: '4 / 3', border: '2px solid var(--ink)', borderRadius: 10, overflow: 'hidden', background: '#FFF' }}>
                    <AuthorizedImg src={cur.assetUrl} token={seatToken} alt="Current revealed drawing" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                  </div>
                ) : (
                  <div style={{ fontFamily: 'var(--font-display)', fontSize: '1.4rem', fontWeight: 700, textAlign: 'center', padding: 12 }}>
                    {cur.text ?? 'Skipped'}
                  </div>
                )}

                {cur.isOwnEntry ? (
                  <p style={{ textAlign: 'center', color: 'var(--ink-muted)', margin: 0, fontWeight: 700 }}>
                    That’s your card! Listen to everyone laugh.
                  </p>
                ) : (
                  <div className="reaction-grid">
                    {REACTION_META.map((r) => {
                      const active = cur.myReactions?.includes(r.id);
                      return (
                        <button
                          key={r.id}
                          type="button"
                          className={`reaction-btn ${active ? 'reaction-btn--active' : ''}`}
                          aria-pressed={active}
                          onClick={() =>
                            void act({ type: 'react', entryId: cur.entryId, reaction: r.id })
                          }
                        >
                          <span>{r.symbol}</span>
                          <span>{r.label}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            );
          })()}

          {snap.canControl && (
            <button type="button" className="btn btn--primary" onClick={() => void act({ type: 'revealNext' })}>
              Next Reveal
            </button>
          )}
        </main>
      )}

      {/* --- AWARDS VOTING --- */}
      {!snap.waitingForNextGame && pub.phase === 'AWARDS' && pub.awards && (
        <main style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {AWARD_META.map((cat) => {
            const candidates = pub.awards!.candidates[cat.id].filter(
              (c) => cat.id === 'biggest_detour' || c.authorSeatId !== mySeat.seatId
            );
            const myPick = pub.awards!.myVotes?.[cat.id];
            return (
              <section key={cat.id} className="paper-sheet" style={{ padding: 14 }}>
                <h2 style={{ fontSize: '1.25rem', color: 'var(--red-dark)' }}>{cat.label}</h2>
                <p style={{ fontSize: '0.88rem', color: 'var(--ink-soft)', margin: '4px 0 10px' }}>{cat.desc}</p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {candidates.map((cand) => (
                    <button
                      key={cand.id}
                      type="button"
                      className={`btn btn--sm ${myPick === cand.id ? 'btn--green' : ''}`}
                      style={{ whiteSpace: 'normal', textAlign: 'left', justifyContent: 'flex-start', padding: '10px 12px', borderRadius: 12 }}
                      onClick={() =>
                        void act({
                          type: 'voteAward',
                          category: cat.id as AwardCategory,
                          candidateId: cand.id,
                        })
                      }
                    >
                      {cand.label}
                    </button>
                  ))}
                </div>
              </section>
            );
          })}
        </main>
      )}

      {/* --- GALLERY --- */}
      {!snap.waitingForNextGame && pub.phase === 'GALLERY' && (
        <main className="paper-sheet" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h1 style={{ fontSize: '1.5rem', textAlign: 'center' }}>Round Complete!</h1>

          {snap.ownGalleryAssets && snap.ownGalleryAssets.length > 0 && (
            <section>
              <h2 style={{ fontSize: '1.1rem', marginBottom: 8 }}>Your Drawings</h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 10 }}>
                {snap.ownGalleryAssets.map((a) => (
                  <div key={a.assetId} className="solo-gallery-card">
                    <AuthorizedImg src={a.assetUrl} token={seatToken} alt={a.promptText ?? 'Your drawing'} />
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => void handleSaveOwnDrawing(a.assetUrl, a.step)}
                    >
                      Save PNG
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {pub.galleryChains && pub.galleryChains.length > 0 && (
            <section>
              <h2 style={{ fontSize: '1.1rem', marginBottom: 8 }}>Download a Story Strip</h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {pub.galleryChains.map((ch) => (
                  <button
                    key={ch.chainId}
                    type="button"
                    className="btn btn--sm btn--blue"
                    onClick={async () => {
                      try {
                        const blob = await generateChainCollageBlob(ch, seatToken!);
                        triggerBlobDownload(blob, `doodle-loop-${pub.code}-${ch.originNickname}.png`);
                      } catch {
                        onToast('Could not export strip.', true);
                      }
                    }}
                  >
                    Save {ch.originNickname}’s Story
                  </button>
                ))}
              </div>
            </section>
          )}

          {snap.canControl && (
            <button type="button" className="btn btn--green btn--lg" onClick={() => void act({ type: 'playAgain' })}>
              Play Again
            </button>
          )}
        </main>
      )}

      {/* Discreet Captain Host Controls Modal */}
      {hostMenuOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Host controls">
          <div className="paper-sheet modal-card">
            <h2 style={{ marginBottom: 12 }}>Host Controls</h2>
            {(pub.reclaimRequests?.length ?? 0) > 0 && (
              <section
                style={{
                  background: '#FFF5CC',
                  border: '2px solid var(--ink)',
                  borderRadius: 'var(--r-md)',
                  padding: 10,
                  marginBottom: 12,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <strong style={{ fontSize: '0.9rem' }}>Rejoin Requests</strong>
                {pub.reclaimRequests.map((req) => (
                  <div
                    key={req.requestId}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <AvatarIcon avatarId={req.avatarId} size={30} />
                      <span style={{ fontWeight: 700 }}>{req.nickname}</span>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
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
                  </div>
                ))}
              </section>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {pub.phase === 'LOBBY' && (
                <button type="button" className="btn btn--green" disabled={pub.activePlayerCount < 2} onClick={() => { setHostMenuOpen(false); void act({ type: 'start' }); }}>
                  Start Game
                </button>
              )}
              {pub.phase === 'INTERSTITIAL' && (
                <button type="button" className="btn btn--green" onClick={() => { setHostMenuOpen(false); void act({ type: 'finishStep' }); }}>
                  Continue Now
                </button>
              )}
              {['CHOOSE', 'DRAW', 'GUESS'].includes(pub.phase) && (
                <>
                  <button type="button" className="btn btn--yellow" onClick={() => { setHostMenuOpen(false); void act({ type: pub.paused ? 'resume' : 'pause' }); }}>
                    {pub.paused ? 'Resume Timer' : 'Pause Game'}
                  </button>
                  {pub.deadlineAt !== null && !pub.extendedThisStep && (
                    <button type="button" className="btn" onClick={() => { setHostMenuOpen(false); void act({ type: 'extendStep' }); }}>
                      Extend +30s
                    </button>
                  )}
                  <button type="button" className="btn" onClick={() => { setHostMenuOpen(false); void act({ type: 'finishStep' }); }}>
                    Finish Step Now
                  </button>
                </>
              )}
              {pub.phase === 'REVEAL' && (
                <>
                  <button type="button" className="btn btn--primary" onClick={() => void act({ type: 'revealNext' })}>
                    Next Reveal
                  </button>
                  <button type="button" className="btn" onClick={() => void act({ type: 'revealPrev' })}>
                    Previous Revealed
                  </button>
                  <button type="button" className="btn" onClick={() => { setHostMenuOpen(false); void act({ type: 'skipAwards' }); }}>
                    Skip to Gallery
                  </button>
                </>
              )}
              {pub.phase === 'AWARDS' && (
                <button type="button" className="btn btn--green" onClick={() => { setHostMenuOpen(false); void act({ type: 'finishAwards' }); }}>
                  Show Winners & Gallery
                </button>
              )}
              {pub.phase !== 'LOBBY' && (
                <button type="button" className="btn" onClick={() => { setHostMenuOpen(false); void act({ type: 'playAgain' }); }}>
                  Back to Lobby
                </button>
              )}
              <button type="button" className="btn btn--danger" onClick={() => { setHostMenuOpen(false); void act({ type: 'endRoom' }); }}>
                End Room
              </button>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn" onClick={() => setHostMenuOpen(false)}>Close</button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={confirmBlankGuess}
        title="Submit blank guess?"
        body="Your guess is empty. If you pass it along, the next player will get a bonus prompt."
        confirmLabel="Submit blank"
        cancelLabel="Keep typing"
        onConfirm={() => {
          setConfirmBlankGuess(false);
          void submitGuess(true);
        }}
        onCancel={() => setConfirmBlankGuess(false)}
      />

      <ConfirmModal
        open={confirmLeave}
        title="Leave this room?"
        body="Leaving gives up your active seat for this round. You’ll need the host to restore you if you want back in."
        confirmLabel="Leave Room"
        cancelLabel="Stay"
        danger
        onConfirm={() => void handleLeave()}
        onCancel={() => setConfirmLeave(false)}
      />
    </div>
  );
};
