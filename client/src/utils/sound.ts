// Subtle synthesized UI cues for TV only (phones stay silent by default per PRD)
let audioCtx: AudioContext | null = null;
let muted = false;

export function unlockTvAudio(): void {
  try {
    if (!audioCtx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx?.state === 'suspended') {
      void audioCtx.resume();
    }
  } catch {
    // Audio optional
  }
}

export function setTvMuted(value: boolean): void {
  muted = value;
}

export function isTvMuted(): boolean {
  return muted;
}

function playTone(freq: number, durationMs: number, delayMs = 0, type: OscillatorType = 'triangle', gainPeak = 0.08): void {
  if (muted || !audioCtx || audioCtx.state !== 'running') return;
  try {
    const start = audioCtx.currentTime + delayMs / 1000;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(gainPeak, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + durationMs / 1000);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(start);
    osc.stop(start + durationMs / 1000 + 0.03);
  } catch {
    // Ignore audio errors
  }
}

export function playRoundStartSound(): void {
  playTone(392, 160, 0);
  playTone(523.25, 180, 120);
  playTone(659.25, 260, 240);
}

export function playLockedSound(): void {
  playTone(587.33, 120, 0, 'sine', 0.06);
}

export function playRevealFlipSound(): void {
  playTone(440, 120, 0, 'triangle', 0.07);
  playTone(659.25, 190, 90, 'triangle', 0.07);
}
