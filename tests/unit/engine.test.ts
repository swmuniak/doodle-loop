import { describe, expect, it } from 'vitest';
import {
  ALL_PROMPTS,
  PROMPT_COUNTS_BY_CATEGORY,
  loadPromptPack,
} from '../../shared/prompts.js';
import { BUNDLED_DOODLES } from '../../shared/bundledDoodles.js';
import { RANDOM_FACTS } from '../../shared/facts.js';
import {
  assignUniqueStarterChoices,
  computeAwardWinners,
  createSeededRng,
  disambiguateNickname,
  generateRoundSchedule,
  rerollStarterChoices,
  resolveModeForPlayerCount,
  shuffle,
  stepTypeForStep,
} from '../../shared/engine.js';
import type { InternalChain } from '../../shared/types.js';

describe('Prompt library and bundled doodles', () => {
  it('ships >=180 original curated prompts with >=30 per category and >=30 bundled doodles', () => {
    expect(ALL_PROMPTS.length).toBeGreaterThanOrEqual(180);
    for (const count of Object.values(PROMPT_COUNTS_BY_CATEGORY)) {
      expect(count).toBeGreaterThanOrEqual(30);
    }
    expect(BUNDLED_DOODLES.length).toBeGreaterThanOrEqual(30);
    // All prompt texts unique
    const lower = new Set(ALL_PROMPTS.map((p) => p.text.toLowerCase()));
    expect(lower.size).toBe(ALL_PROMPTS.length);
  });

  it('loads data-driven packs including custom prompts', () => {
    const animals = loadPromptPack('animals', 'family');
    expect(animals.length).toBeGreaterThanOrEqual(24);
    expect(animals.every((p) => p.category === 'animals')).toBe(true);

    const custom = loadPromptPack('custom', 'family', ['A', 'B', 'C', 'D', 'E', 'F']);
    expect(custom).toHaveLength(6);
    expect(custom.every((p) => p.category === 'custom')).toBe(true);
  });

  it('provides >=120 unique simple Telestrations-style clues in the classic pack', () => {
    const classic = loadPromptPack('classic', 'family');
    expect(classic.length).toBeGreaterThanOrEqual(120);
    expect(classic.every((p) => p.category === 'classic')).toBe(true);
    const unique = new Set(classic.map((p) => p.text.toLowerCase()));
    expect(unique.size).toBe(classic.length);
    // Keep classic clues concise (simple nouns, actions, ideas)
    expect(classic.every((p) => p.text.split(/\s+/).length <= 5)).toBe(true);

    const mixed = loadPromptPack('mixed', 'family');
    expect(mixed.length).toBeGreaterThanOrEqual(100);
    expect(mixed.every((p) => p.category !== 'classic')).toBe(true);
  });

  it('provides >=200 unique concise family-friendly random facts', () => {
    expect(RANDOM_FACTS.length).toBeGreaterThanOrEqual(200);
    const uniqueTexts = new Set(RANDOM_FACTS.map((f) => f.text.toLowerCase().trim()));
    expect(uniqueTexts.size).toBe(RANDOM_FACTS.length);
    const uniqueIds = new Set(RANDOM_FACTS.map((f) => f.id));
    expect(uniqueIds.size).toBe(RANDOM_FACTS.length);
    for (const fact of RANDOM_FACTS) {
      expect(fact.category.trim().length).toBeGreaterThan(0);
      expect(fact.text.trim().length).toBeGreaterThan(0);
      expect(fact.text.length).toBeLessThanOrEqual(220);
    }
  });
});

describe('G01: Full Loop routing across 3–8 players (500 seeded rounds)', () => {
  it('draws own clue at step 1 then passes through every other player with alternating types', () => {
    const rng = createSeededRng(20270101);
    const counts = [3, 4, 5, 6, 7, 8];

    for (let r = 0; r < 500; r++) {
      const n = counts[r % counts.length];
      const seats = Array.from({ length: n }, (_, i) => `seat_${i}`);
      const roster = shuffle(seats, rng);
      const schedule = generateRoundSchedule(roster, 'full_loop');

      expect(schedule.totalSteps).toBe(n + 1);
      const pairKeys = new Set<string>();
      const seatStepKeys = new Set<string>();
      const chainAuthorsAfterPrompt = Array.from({ length: n }, () => new Set<string>());
      let entryTotal = 0;

      for (const s of schedule.steps) {
        expect(s.type).toBe(stepTypeForStep(s.step));
        expect(s.assignments).toHaveLength(n);
        const seatsThisStep = new Set<string>();

        for (const a of s.assignments) {
          const offset = s.step <= 1 ? 0 : s.step - 1;
          expect(a.seatIndex).toBe((a.chainIndex + offset) % n);
          expect(roster[a.seatIndex]).toBe(a.seatId);

          // One role per seat per step
          expect(seatsThisStep.has(a.seatId)).toBe(false);
          seatsThisStep.add(a.seatId);

          // Unique (chain, step) and (step, seat)
          const csKey = `${a.chainIndex}:${s.step}`;
          const ssKey = `${s.step}:${a.seatId}`;
          expect(pairKeys.has(csKey)).toBe(false);
          expect(seatStepKeys.has(ssKey)).toBe(false);
          pairKeys.add(csKey);
          seatStepKeys.add(ssKey);

          // Player draws their own selected clue at step 1, then passes to others for steps 2..n
          if (s.step <= 1) {
            expect(a.seatId).toBe(roster[a.chainIndex]);
          } else {
            expect(a.seatId).not.toBe(roster[a.chainIndex]);
          }
          if (s.step >= 1) {
            chainAuthorsAfterPrompt[a.chainIndex].add(a.seatId);
          }
          entryTotal++;
        }
      }
      expect(entryTotal).toBe(n * (n + 1));
      for (const authors of chainAuthorsAfterPrompt) {
        expect(authors.size).toBe(n);
      }
    }
  });
});

describe('G02: Two-player Pass & Twist and Extended Loop', () => {
  it('keeps prompt and first draw on the same author, then alternates 6 draw/guess turns for 2-player mode', () => {
    const roster = ['alice', 'bob'];
    const resolved = resolveModeForPlayerCount('full_loop', 2);
    expect(resolved).toEqual({ ok: true, mode: 'two_player' });

    const schedule = generateRoundSchedule(roster, 'two_player');
    expect(schedule.totalSteps).toBe(7);
    expect(schedule.steps[0].type).toBe('prompt');
    expect(schedule.steps[1].type).toBe('draw');
    expect(schedule.steps[2].type).toBe('guess');
    expect(schedule.steps[6].type).toBe('guess');
    // Step 0 clue picker draws their own clue at step 1
    expect(schedule.steps[1].assignments[0].seatId).toBe(
      schedule.steps[0].assignments[0].seatId
    );
    // Alternate authors on every pass from step 2 onward
    for (let s = 2; s < 7; s++) {
      expect(schedule.steps[s].assignments[0].seatId).not.toBe(
        schedule.steps[s - 1].assignments[0].seatId
      );
    }
  });

  it('assigns Nx(2N+1) entries correctly for 3-player and 4-player extended loops', () => {
    for (const n of [3, 4]) {
      const roster = Array.from({ length: n }, (_, i) => `p${i}`);
      const resolved = resolveModeForPlayerCount('extended_loop', n);
      expect(resolved).toEqual({ ok: true, mode: 'extended_loop' });
      const schedule = generateRoundSchedule(roster, 'extended_loop');
      expect(schedule.totalSteps).toBe(n * 2 + 1);
      const count = schedule.steps.reduce((acc, s) => acc + s.assignments.length, 0);
      expect(count).toBe(n * (n * 2 + 1));
    }
  });
});

describe('Starters, nicknames, and tie-friendly awards', () => {
  it('gives 8 players 3 distinct private prompt choices with zero cross-seat overlap and fresh rerolls', () => {
    const rng = createSeededRng(42);
    const deck = loadPromptPack('mixed', 'family');
    const roster = Array.from({ length: 8 }, (_, i) => `s${i}`);
    const { bySeat, reservedIds } = assignUniqueStarterChoices(roster, deck, [], rng, 3);

    expect(new Set(reservedIds).size).toBe(24);
    for (const id of roster) {
      expect(bySeat[id]).toHaveLength(3);
    }

    const rerolled = rerollStarterChoices(deck, reservedIds, rng, 3);
    expect(rerolled).toHaveLength(3);
    for (const p of rerolled) {
      expect(reservedIds).not.toContain(p.id);
    }
  });

  it('disambiguates duplicate nicknames inside a room cleanly', () => {
    const names: string[] = [];
    const n1 = disambiguateNickname('Sam', names);
    names.push(n1);
    const n2 = disambiguateNickname('sam', names);
    names.push(n2);
    const n3 = disambiguateNickname('Sam', names);
    expect([n1, n2, n3]).toEqual(['Sam', 'sam (2)', 'Sam (3)']);
  });

  it('shares recognition on award ties', () => {
    const chains: InternalChain[] = [
      {
        chainId: 'c1',
        chainIndex: 0,
        originSeatId: 's1',
        hidden: false,
        entries: [
          {
            entryId: 'e1',
            roundId: 'r1',
            chainId: 'c1',
            chainIndex: 0,
            step: 1,
            type: 'draw',
            authorSeatId: 's2',
            status: 'submitted',
            isRecovery: false,
            assetId: 'a1',
            submittedAt: 1,
            version: 1,
            hidden: false,
            reactions: { laugh: [], nailed_it: [], unexpected: [], brilliant_art: [] },
          },
          {
            entryId: 'e2',
            roundId: 'r1',
            chainId: 'c1',
            chainIndex: 0,
            step: 1,
            type: 'draw',
            authorSeatId: 's3',
            status: 'submitted',
            isRecovery: false,
            assetId: 'a2',
            submittedAt: 1,
            version: 1,
            hidden: false,
            reactions: { laugh: [], nailed_it: [], unexpected: [], brilliant_art: [] },
          },
        ],
      },
    ];
    const winners = computeAwardWinners(
      {
        biggest_detour: {},
        great_doodle: { s1: 'e1', s2: 'e2' },
        best_guess: {},
      },
      chains,
      { s1: 'A', s2: 'B', s3: 'C' },
      'r_test'
    );
    expect(winners.great_doodle).toHaveLength(2);
    expect(winners.great_doodle.every((w) => w.assetUrl?.startsWith('/api/rooms/r_test/assets/'))).toBe(true);
  });
});
