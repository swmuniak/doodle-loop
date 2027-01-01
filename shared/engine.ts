import {
  MAX_NICKNAME_LENGTH,
  MAX_PLAYERS,
  MAX_PLAYERS_EXTENDED,
  MIN_PLAYERS_EXTENDED,
  MIN_PLAYERS_FULL,
  MIN_PLAYERS_TWO_PLAYER,
} from './constants.js';
import type {
  AwardCategory,
  AwardWinner,
  GameMode,
  InternalChain,
  PromptChoice,
  StepType,
} from './types.js';

export type Rng = () => number;

export function createSeededRng(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: readonly T[], rng: Rng = Math.random): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function resolveModeForPlayerCount(
  requestedMode: GameMode,
  playerCount: number
): { ok: true; mode: GameMode } | { ok: false; reason: string } {
  if (playerCount < MIN_PLAYERS_TWO_PLAYER) {
    return { ok: false, reason: 'At least 2 players are needed to start a round.' };
  }
  if (playerCount > MAX_PLAYERS) {
    return { ok: false, reason: `Maximum ${MAX_PLAYERS} players per room.` };
  }
  if (playerCount === 2) {
    return { ok: true, mode: 'two_player' };
  }
  if (requestedMode === 'two_player') {
    return { ok: true, mode: 'full_loop' };
  }
  if (requestedMode === 'extended_loop') {
    if (playerCount >= MIN_PLAYERS_EXTENDED && playerCount <= MAX_PLAYERS_EXTENDED) {
      return { ok: true, mode: 'extended_loop' };
    }
    return { ok: true, mode: 'full_loop' };
  }
  if (playerCount < MIN_PLAYERS_FULL) {
    return { ok: true, mode: 'two_player' };
  }
  return { ok: true, mode: 'full_loop' };
}

export function stepPassOffset(step: number): number {
  return step <= 1 ? 0 : step - 1;
}

export function computeTotalSteps(mode: GameMode, playerCount: number): number {
  if (mode === 'two_player') {
    return 7; // prompt + draw own + 5 alternating turns (6 draw/guess turns total)
  }
  if (mode === 'extended_loop') {
    return playerCount * 2 + 1;
  }
  return playerCount + 1; // prompt + draw own + pass across every other player
}

export function stepTypeForStep(step: number): StepType {
  if (step === 0) return 'prompt';
  return step % 2 === 1 ? 'draw' : 'guess';
}

export function authorSeatIndexForChain(
  chainIndex: number,
  step: number,
  playerCount: number
): number {
  return (chainIndex + stepPassOffset(step)) % playerCount;
}

export function chainIndexForSeat(
  seatIndex: number,
  step: number,
  playerCount: number
): number {
  const offset = stepPassOffset(step);
  return (((seatIndex - offset) % playerCount) + playerCount) % playerCount;
}

export function generateRoundSchedule(
  roster: readonly string[],
  mode: GameMode
): {
  totalSteps: number;
  steps: Array<{
    step: number;
    type: StepType;
    assignments: Array<{ chainIndex: number; seatId: string; seatIndex: number }>;
  }>;
} {
  const n = roster.length;
  const totalSteps = computeTotalSteps(mode, n);
  const steps: Array<{
    step: number;
    type: StepType;
    assignments: Array<{ chainIndex: number; seatId: string; seatIndex: number }>;
  }> = [];

  for (let s = 0; s < totalSteps; s++) {
    const type = stepTypeForStep(s);
    const assignments: Array<{ chainIndex: number; seatId: string; seatIndex: number }> = [];
    for (let chainIndex = 0; chainIndex < n; chainIndex++) {
      const seatIndex = authorSeatIndexForChain(chainIndex, s, n);
      assignments.push({
        chainIndex,
        seatId: roster[seatIndex],
        seatIndex,
      });
    }
    steps.push({ step: s, type, assignments });
  }

  return { totalSteps, steps };
}

export function assignUniqueStarterChoices(
  roster: readonly string[],
  deck: readonly PromptChoice[],
  excludePromptIds: readonly string[],
  rng: Rng = Math.random,
  choicesPerSeat = 3
): {
  bySeat: Record<string, PromptChoice[]>;
  reservedIds: string[];
} {
  const exclude = new Set(excludePromptIds);
  let pool = shuffle(
    deck.filter((p) => !exclude.has(p.id)),
    rng
  );
  // If deck is smaller than needed after excluding previous round, top up from excluded
  if (pool.length < roster.length * choicesPerSeat) {
    const fallback = shuffle(
      deck.filter((p) => exclude.has(p.id)),
      rng
    );
    pool = [...pool, ...fallback];
  }

  const bySeat: Record<string, PromptChoice[]> = {};
  const reservedIds: string[] = [];
  let cursor = 0;

  for (const seatId of roster) {
    const picks: PromptChoice[] = [];
    while (picks.length < choicesPerSeat && cursor < pool.length) {
      picks.push(pool[cursor]);
      reservedIds.push(pool[cursor].id);
      cursor++;
    }
    bySeat[seatId] = picks;
  }

  return { bySeat, reservedIds };
}

export function rerollStarterChoices(
  deck: readonly PromptChoice[],
  usedIds: readonly string[],
  rng: Rng = Math.random,
  choicesPerSeat = 3
): PromptChoice[] {
  const used = new Set(usedIds);
  let fresh = shuffle(
    deck.filter((p) => !used.has(p.id)),
    rng
  );
  if (fresh.length < choicesPerSeat) {
    fresh = shuffle(deck, rng);
  }
  return fresh.slice(0, choicesPerSeat);
}

export function disambiguateNickname(
  rawName: string,
  existingNicknames: readonly string[]
): string {
  const cleaned = rawName.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, MAX_NICKNAME_LENGTH);
  const base = cleaned.length > 0 ? cleaned : 'Player';
  const taken = new Set(existingNicknames.map((n) => n.toLowerCase()));
  if (!taken.has(base.toLowerCase())) {
    return base;
  }
  for (let i = 2; i <= 99; i++) {
    const suffix = ` (${i})`;
    const truncated = base.slice(0, MAX_NICKNAME_LENGTH - suffix.length).trimEnd();
    const candidate = `${truncated}${suffix}`;
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `${base.slice(0, MAX_NICKNAME_LENGTH - 3)}*`;
}

export function computeAwardWinners(
  votes: Record<AwardCategory, Record<string, string>>,
  chains: readonly InternalChain[],
  seatNames: Record<string, string>,
  roomId = ''
): Record<AwardCategory, AwardWinner[]> {
  const urlFor = (assetId?: string) =>
    assetId ? (roomId ? `/api/rooms/${roomId}/assets/${assetId}` : `/api/assets/${assetId}`) : undefined;
  const makeEntryInfo = (candidateId: string, category: AwardCategory): Omit<AwardWinner, 'votes'> | null => {
    if (category === 'biggest_detour') {
      const chain = chains.find((c) => c.chainId === candidateId && !c.hidden);
      if (!chain) return null;
      const first = chain.entries.find((e) => !e.hidden && e.type === 'prompt');
      const last = [...chain.entries].reverse().find((e) => !e.hidden);
      return {
        candidateId,
        label: first?.text ?? 'Story Chain',
        chainId: chain.chainId,
        authorNickname: seatNames[chain.originSeatId] ?? 'Player',
        text: last?.text,
        assetUrl: urlFor(last?.assetId),
      };
    }
    for (const chain of chains) {
      if (chain.hidden) continue;
      const entry = chain.entries.find((e) => e.entryId === candidateId && !e.hidden);
      if (entry) {
        return {
          candidateId,
          label: entry.text ?? `${seatNames[entry.authorSeatId] ?? 'Player'}'s drawing`,
          chainId: chain.chainId,
          step: entry.step,
          authorNickname: seatNames[entry.authorSeatId] ?? 'Player',
          text: entry.text,
          assetUrl: urlFor(entry.assetId),
        };
      }
    }
    return null;
  };

  const result: Record<AwardCategory, AwardWinner[]> = {
    biggest_detour: [],
    great_doodle: [],
    best_guess: [],
  };

  for (const cat of ['biggest_detour', 'great_doodle', 'best_guess'] as AwardCategory[]) {
    const counts = new Map<string, number>();
    for (const candidateId of Object.values(votes[cat] ?? {})) {
      if (!candidateId) continue;
      counts.set(candidateId, (counts.get(candidateId) ?? 0) + 1);
    }
    let maxVotes = 0;
    for (const c of counts.values()) {
      if (c > maxVotes) maxVotes = c;
    }
    if (maxVotes === 0) continue;
    for (const [candidateId, count] of counts.entries()) {
      if (count !== maxVotes) continue;
      const info = makeEntryInfo(candidateId, cat);
      if (info) {
        result[cat].push({ ...info, votes: count });
      }
    }
  }

  return result;
}
