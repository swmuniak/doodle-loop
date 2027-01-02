import crypto from 'node:crypto';
import {
  BOT_PERSONAS,
  DRAW_UPLOAD_GRACE_MS,
  GALLERY_TTL_MS,
  INTERSTITIAL_MS,
  MAX_CUSTOM_PROMPT_LENGTH,
  MAX_GUESS_LENGTH,
  MAX_PLAYERS,
  ROOM_IDLE_TTL_MS,
  STEP_EXTENSION_MS,
  TEMPOS,
} from '../shared/constants.js';
import { BUNDLED_DOODLES } from '../shared/bundledDoodles.js';
import {
  assignUniqueStarterChoices,
  chainIndexForSeat,
  computeAwardWinners,
  disambiguateNickname,
  rerollStarterChoices,
  resolveModeForPlayerCount,
  shuffle,
  stepTypeForStep,
  computeTotalSteps,
  type Rng,
} from '../shared/engine.js';
import {
  loadPromptPack,
  QUICKDRAW_COMBO_CHOICES,
  QUICKDRAW_SINGLE_CHOICES,
  RECOVERY_PROMPTS,
} from '../shared/prompts.js';
import { formatQuickDrawLabel, FUN_QUICKDRAW_CATEGORIES } from '../shared/quickdrawCatalog.js';
import type {
  AvatarId,
  AwardCandidate,
  AwardCategory,
  AwardsStateView,
  DisclosedChainView,
  DisclosedEntryView,
  DraftRecord,
  GameMode,
  InternalChain,
  InternalEntry,
  InternalRoom,
  InternalSeat,
  PlayerSnapshot,
  PrivateAssignment,
  PromptChoice,
  PublicRoomState,
  PublicSeatView,
  ReactionType,
  RevealStateView,
  RoomSettings,
  TvSnapshot,
} from '../shared/types.js';
import {
  renderRecoveryPngBuffer,
  validateStrokeOps,
  validateSubmittedImage,
} from './imageValidation.js';
import {
  generateBotDrawingForText,
  generateBotDrawingSyncFromBank,
  generateBotGuessForImage,
} from './quickdrawEngine.js';
import { createGeminiBots, type GeminiBots } from './geminiBots.js';
import type { PersistenceStore, StoredAsset } from './persistence/store.js';
import {
  generateOpaqueToken,
  generateRoomCode,
  hashToken,
  normalizeRoomCode,
  sanitizePlainText,
  timingSafeEqualStr,
} from './security.js';

export type CallerAuth =
  | { role: 'tv_host'; roomId: string }
  | { role: 'display_only'; roomId: string }
  | { role: 'player'; roomId: string; seatId: string; isCaptain: boolean };

export class RoomError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
    this.name = 'RoomError';
  }
}

export interface RoomUpdateListener {
  onRoomUpdated(room: InternalRoom): void;
  onSeatKicked(roomId: string, seatId: string): void;
  onRoomClosed(roomId: string): void;
}

const DEFAULT_SETTINGS: RoomSettings = {
  mode: 'full_loop',
  tempo: 'standard',
  promptPack: 'classic',
  difficulty: 'family',
  allowCustomStarters: true,
  customPrompts: [],
  fillWithBots: false,
};

const VALID_AVATARS = new Set<AvatarId>([
  'nib',
  'crayon',
  'brushy',
  'marker',
  'chalky',
  'inky',
  'rubby',
  'ruler',
]);

const LOCK_TIMEOUT_MS = 15_000;
const RECLAIM_TOKEN_TTL_MS = 2 * 60 * 1000;

interface ReclaimPickup {
  roomId: string;
  seatId: string;
  status: 'approved' | 'denied';
  seatToken?: string;
  expiresAt: number;
}

export class RoomManager {
  private readonly locks = new Map<string, Promise<unknown>>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly autoRevealTimers = new Map<string, NodeJS.Timeout>();
  private readonly roomCache = new Map<string, InternalRoom>();
  private readonly draftCache = new Map<string, Map<string, DraftRecord>>();
  private readonly draftAssetCache = new Map<string, Map<string, StoredAsset>>();
  private readonly roomCodeExpiryCache = new Map<string, number>();
  private readonly reclaimPickups = new Map<string, ReclaimPickup>();
  private readonly botTaskKeys = new Set<string>();
  private readonly listeners = new Set<RoomUpdateListener>();
  private readonly sweeper: NodeJS.Timeout;
  private readonly watchdog: NodeJS.Timeout;

  constructor(
    private readonly store: PersistenceStore,
    private readonly rng: Rng = Math.random,
    private readonly gemini: GeminiBots = createGeminiBots(store)
  ) {
    this.sweeper = setInterval(() => {
      void this.sweepExpiredRooms();
      this.pruneReclaimPickups();
    }, 5 * 60 * 1000);
    this.sweeper.unref?.();

    // Failsafe watchdog catches any missed setTimeout or transient tick error
    this.watchdog = setInterval(() => {
      this.runDeadlineWatchdog();
    }, 2_000);
    this.watchdog.unref?.();
  }

  get geminiEnabled():boolean { return this.gemini.enabled; }
  get geminiGuessingEnabled():boolean { return this.gemini.guessingEnabled; }
  get geminiDrawingEnabled():boolean { return this.gemini.drawingEnabled; }

  private roomHasActiveBots(room: InternalRoom): boolean {
    if (room.phase === 'LOBBY') {
      return room.seats.some((s) => s.isBot && !s.left && !s.kicked);
    }
    const seatMap = new Map(room.seats.map((s) => [s.seatId, s]));
    return room.roster.some((id) => Boolean(seatMap.get(id)?.isBot));
  }

  private syncBotSeatsUnsafe(room: InternalRoom): void {
    if (room.phase !== 'LOBBY') return;
    const activeHumans = room.seats.filter((s) => !s.isBot && !s.left && !s.kicked);
    const desiredBots =
      room.settings.fillWithBots && activeHumans.length >= 2 && activeHumans.length <= 4
        ? 6 - activeHumans.length
        : 0;
    const activeBots = room.seats.filter((s) => s.isBot && !s.left && !s.kicked);

    if (activeBots.length > desiredBots) {
      const dropIds = new Set(activeBots.slice(desiredBots).map((b) => b.seatId));
      room.seats = room.seats.filter((s) => !dropIds.has(s.seatId));
    } else if (activeBots.length < desiredBots) {
      const usedBase = new Set(activeBots.map((b) => b.baseNickname.toLowerCase()));
      const takenNicknames = room.seats.filter((s) => !s.left && !s.kicked).map((s) => s.nickname);
      const needed = desiredBots - activeBots.length;
      for (let i = 0; i < needed; i++) {
        const persona =
          BOT_PERSONAS.find((p) => !usedBase.has(p.nickname.toLowerCase())) ??
          BOT_PERSONAS[i % BOT_PERSONAS.length];
        usedBase.add(persona.nickname.toLowerCase());
        const nickname = disambiguateNickname(persona.nickname, takenNicknames);
        takenNicknames.push(nickname);
        room.seats.push({
          seatId: `bot_${persona.id}_${crypto.randomBytes(2).toString('hex')}`,
          seatTokenHash: '',
          nickname,
          baseNickname: persona.nickname,
          avatarId: persona.avatarId,
          connected: true,
          ready: true,
          waitingForNextGame: false,
          left: false,
          kicked: false,
          joinOrder: room.seats.length + 1,
          lastSeenAt: Date.now(),
          isBot: true,
        });
      }
    }

    if (desiredBots > 0) {
      room.settings.promptPack = 'quickdraw';
      room.settings.allowCustomStarters = false;
    }
  }

  private dealBalancedQuickDrawChoices(
    roster: readonly string[],
    excludePromptIds: readonly string[],
    choicesPerSeat = 3
  ): { bySeat: Record<string, PromptChoice[]>; reservedIds: string[] } {
    const exclude = new Set(excludePromptIds);
    const freshSingles = shuffle(
      QUICKDRAW_SINGLE_CHOICES.filter((p) => !exclude.has(p.id)),
      this.rng
    );
    const freshCombos = shuffle(
      QUICKDRAW_COMBO_CHOICES.filter((p) => !exclude.has(p.id)),
      this.rng
    );
    const singlesPool =
      freshSingles.length >= roster.length * 2
        ? freshSingles
        : [...freshSingles, ...shuffle(QUICKDRAW_SINGLE_CHOICES.filter((p) => exclude.has(p.id)), this.rng)];
    const combosPool =
      freshCombos.length >= roster.length * 2
        ? freshCombos
        : [...freshCombos, ...shuffle(QUICKDRAW_COMBO_CHOICES.filter((p) => exclude.has(p.id)), this.rng)];

    let sIdx = 0;
    let cIdx = 0;
    const bySeat: Record<string, PromptChoice[]> = {};
    const reservedIds: string[] = [];

    for (let r = 0; r < roster.length; r++) {
      const seatId = roster[r];
      // Alternate 2 combos + 1 single and 1 combo + 2 singles for fun variety
      const comboTarget = r % 2 === 0 ? 2 : 1;
      const singleTarget = Math.max(0, choicesPerSeat - comboTarget);
      const hand: PromptChoice[] = [];
      for (let i = 0; i < comboTarget && cIdx < combosPool.length; i++) {
        const c = combosPool[cIdx++];
        hand.push(c);
        reservedIds.push(c.id);
      }
      for (let i = 0; i < singleTarget && sIdx < singlesPool.length; i++) {
        const s = singlesPool[sIdx++];
        hand.push(s);
        reservedIds.push(s.id);
      }
      bySeat[seatId] = shuffle(hand, this.rng);
    }
    return { bySeat, reservedIds };
  }

  private scheduleBotSubmissions(roomId: string, roundId: string, step: number): void {
    const key = `${roomId}:${roundId}:${step}`;
    if (this.botTaskKeys.has(key)) return;
    this.botTaskKeys.add(key);

    const timer = setTimeout(() => {
      void this.executeBotSubmissions(roomId, roundId, step, key);
    }, 90);
    timer.unref?.();
  }

  private async executeBotSubmissions(
    roomId: string,
    roundId: string,
    step: number,
    key: string
  ): Promise<void> {
    try {
      // Phase A: snapshot pending bot tasks inside lock
      let expectedPhase: 'CHOOSE' | 'DRAW' | 'GUESS' | null = null;
      const tasks: Array<{
        seatId: string;
        type: 'prompt' | 'draw' | 'guess';
        choiceText?: string;
        promptText?: string;
        assetBytes?: Buffer;
      }> = [];

      await this.withLock(roomId, async () => {
        const room = await this.loadRoomUnsafe(roomId);
        if (!room || room.paused || room.roundId !== roundId || room.step !== step) return;
        if (room.phase !== 'CHOOSE' && room.phase !== 'DRAW' && room.phase !== 'GUESS') return;
        expectedPhase = room.phase;

        const seatMap = new Map(room.seats.map((s) => [s.seatId, s]));
        const type = stepTypeForStep(step);

        for (let seatIndex = 0; seatIndex < room.roster.length; seatIndex++) {
          const seatId = room.roster[seatIndex];
          const seat = seatMap.get(seatId);
          if (!seat?.isBot || room.stepSubmissions[seatId]) continue;

          if (type === 'prompt') {
            const st = room.starters[seatId];
            const choices = st?.choices ?? [];
            const combos = choices.filter((c) => c.id.startsWith('qd-c-'));
            const pick =
              combos.length > 0 && this.rng() < 0.55
                ? combos[Math.floor(this.rng() * combos.length)]
                : choices[Math.floor(this.rng() * choices.length)];
            tasks.push({
              seatId,
              type: 'prompt',
              choiceText:
                pick?.text ??
                formatQuickDrawLabel(
                  FUN_QUICKDRAW_CATEGORIES[Math.floor(this.rng() * FUN_QUICKDRAW_CATEGORIES.length)]
                ),
            });
          } else {
            const chainIndex = chainIndexForSeat(seatIndex, step, room.roster.length);
            const chain = room.chains[chainIndex];
            const prevEntry = chain?.entries.find((e) => e.step === step - 1);
            if (type === 'draw') {
              const promptText =
                prevEntry && prevEntry.status !== 'skipped' && prevEntry.text
                  ? prevEntry.text
                  : formatQuickDrawLabel(
                      FUN_QUICKDRAW_CATEGORIES[Math.floor(this.rng() * FUN_QUICKDRAW_CATEGORIES.length)]
                    );
              tasks.push({ seatId, type: 'draw', promptText });
            } else {
              let assetBytes: Buffer | undefined;
              if (prevEntry?.assetId) {
                if (prevEntry.assetId.startsWith('recovery:')) {
                  assetBytes = renderRecoveryPngBuffer(prevEntry.assetId.slice('recovery:'.length));
                } else {
                  const stored =
                    this.draftAssetCache.get(roomId)?.get(prevEntry.assetId) ??
                    (await this.store.getAsset(roomId, prevEntry.assetId));
                  assetBytes = stored?.bytes;
                }
              }
              tasks.push({ seatId, type: 'guess', assetBytes });
            }
          }
        }
      });

      if (!expectedPhase || tasks.length === 0) return;

      // Phase B: compute drawings & ONNX guesses OUTSIDE room lock
      const computed = await Promise.all(
        tasks.map(async (task) => {
          if (task.type === 'prompt') {
            return { seatId: task.seatId, type: 'prompt' as const, text: task.choiceText! };
          }
          const geminiTask = {roomId,roundId,step,seatId:task.seatId};
          if (task.type === 'draw') {
            const better = await this.gemini.draw(geminiTask, task.promptText ?? '');
            if (better) return {seatId:task.seatId,type:'draw' as const,png:better};
            const res = await generateBotDrawingForText(task.promptText ?? '', this.rng);
            return { seatId: task.seatId, type: 'draw' as const, png: res.png };
          }
          if (task.assetBytes) {
            const better = await this.gemini.guess(geminiTask, task.assetBytes);
            if (better) return {seatId:task.seatId,type:'guess' as const,text:better};
            const guess = await generateBotGuessForImage(task.assetBytes, this.rng);
            return { seatId: task.seatId, type: 'guess' as const, text: guess.text };
          }
          const fallback =
            FUN_QUICKDRAW_CATEGORIES[Math.floor(this.rng() * FUN_QUICKDRAW_CATEGORIES.length)] ?? 'cat';
          return { seatId: task.seatId, type: 'guess' as const, text: formatQuickDrawLabel(fallback) };
        })
      );

      // Phase C: commit results inside lock if step is still active
      await this.withLock(roomId, async () => {
        const room = await this.loadRoomUnsafe(roomId);
        if (
          !room ||
          room.paused ||
          room.roundId !== roundId ||
          room.step !== step ||
          room.phase !== expectedPhase
        ) {
          return;
        }
        let anyRecorded = false;
        for (const item of computed) {
          if (room.stepSubmissions[item.seatId]) continue;
          if (item.type === 'prompt' || item.type === 'guess') {
            await this.recordEntryUnsafe(room, item.seatId, {
              status: 'submitted',
              isRecovery: false,
              text: item.text,
            });
            anyRecorded = true;
          } else {
            const assetId = `a_${room.roundId}_${room.step}_${item.seatId}_${crypto.randomBytes(3).toString('hex')}`;
            await this.store.saveAsset(
              room.roomId,
              assetId,
              {
                assetId,
                roomId: room.roomId,
                roundId: room.roundId,
                step: room.step,
                seatId: item.seatId,
                mime: 'image/png',
                sizeBytes: item.png.length,
                createdAt: Date.now(),
                isDraft: false,
              },
              item.png
            );
            await this.recordEntryUnsafe(room, item.seatId, {
              status: 'submitted',
              isRecovery: false,
              assetId,
              assetMime: 'image/png',
            });
            anyRecorded = true;
          }
        }
        if (anyRecorded) {
          await this.maybeSealIfAllSubmittedUnsafe(room);
        }
      });
    } catch (err) {
      console.error('Bot submission failed for room', roomId, err instanceof Error ? err.message : err);
    } finally {
      this.botTaskKeys.delete(key);
    }
  }

  private pruneReclaimPickups(): void {
    const now = Date.now();
    for (const [id, entry] of this.reclaimPickups.entries()) {
      if (entry.expiresAt <= now) {
        this.reclaimPickups.delete(id);
      }
    }
  }

  private sealingDeadline(room: InternalRoom): number {
    return (room.deadlineAt ?? Infinity) + (room.phase === 'DRAW' ? DRAW_UPLOAD_GRACE_MS : 0);
  }

  private runDeadlineWatchdog(): void {
    const now = Date.now();
    for (const room of this.roomCache.values()) {
      if (room.paused || room.deadlineAt === null) continue;
      if (
        (room.phase === 'INTERSTITIAL' ||
          room.phase === 'CHOOSE' ||
          room.phase === 'DRAW' ||
          room.phase === 'GUESS') &&
        now >= this.sealingDeadline(room) + 250
      ) {
        void this.handleDeadlineTick(
          room.roomId,
          room.roundId,
          room.step,
          room.phase,
          room.revision
        );
      }
    }
  }

  addListener(listener: RoomUpdateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  shutdown(): void {
    clearInterval(this.sweeper);
    clearInterval(this.watchdog);
    for (const t of this.timers.values()) clearTimeout(t);
    for (const t of this.autoRevealTimers.values()) clearTimeout(t);
    this.timers.clear();
    this.autoRevealTimers.clear();
  }

  private async withLock<T>(roomId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(roomId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const next = prev.then(() => gate);
    this.locks.set(roomId, next);
    let timer: NodeJS.Timeout | undefined;
    try {
      await prev;
      return await new Promise<T>((resolve, reject) => {
        timer = setTimeout(() => {
          reject(new RoomError(503, 'ROOM_BUSY', 'Room request timed out. Please retry.'));
        }, LOCK_TIMEOUT_MS);
        timer.unref?.();
        fn().then(resolve, reject);
      });
    } finally {
      if (timer) clearTimeout(timer);
      release();
      if (this.locks.get(roomId) === next) {
        this.locks.delete(roomId);
      }
    }
  }

  private async loadRoomUnsafe(roomId: string): Promise<InternalRoom | null> {
    const cached = this.roomCache.get(roomId);
    if (cached) {
      if (cached.expiresAt <= Date.now()) {
        await this.deleteRoomInternal(cached);
        return null;
      }
      return cached;
    }
    const loaded = await this.store.getRoom(roomId);
    if (!loaded) return null;
    if (loaded.expiresAt <= Date.now()) {
      await this.deleteRoomInternal(loaded);
      return null;
    }
    this.roomCache.set(roomId, loaded);
    this.roomCodeExpiryCache.set(loaded.code, loaded.expiresAt);
    // Warm drafts from store on cold rehydration
    const drafts = await this.store.getDraftsForRoom(roomId);
    const dmap = new Map<string, DraftRecord>();
    for (const d of drafts) dmap.set(d.seatId, d);
    this.draftCache.set(roomId, dmap);
    // Schedule any pending timer from persisted deadline
    this.syncTimers(loaded);
    return loaded;
  }

  private async saveRoomUnsafe(room: InternalRoom, expectedRevision?: number): Promise<void> {
    const now = Date.now();
    room.updatedAt = now;
    if (room.phase === 'GALLERY' || room.phase === 'AWARDS' || room.phase === 'REVEAL') {
      room.expiresAt = now + GALLERY_TTL_MS;
    } else {
      room.expiresAt = now + ROOM_IDLE_TTL_MS;
    }
    try {
      await this.store.saveRoom(room, expectedRevision);
    } catch (err) {
      this.roomCache.delete(room.roomId);
      throw err;
    }
    const prevExpiry = this.roomCodeExpiryCache.get(room.code) ?? 0;
    if (prevExpiry === 0 || Math.abs(room.expiresAt - prevExpiry) > 10 * 60 * 1000) {
      await this.store.setRoomCode(room.code, room.roomId, room.expiresAt);
      this.roomCodeExpiryCache.set(room.code, room.expiresAt);
    }
    this.roomCache.set(room.roomId, room);
    this.syncTimers(room);
    for (const l of this.listeners) l.onRoomUpdated(room);
  }

  private syncTimers(room: InternalRoom): void {
    const existing = this.timers.get(room.roomId);
    if (existing) {
      clearTimeout(existing);
      this.timers.delete(room.roomId);
    }
    const existingAuto = this.autoRevealTimers.get(room.roomId);
    if (existingAuto) {
      clearTimeout(existingAuto);
      this.autoRevealTimers.delete(room.roomId);
    }

    if (room.paused || room.phase === 'CLOSED' || room.phase === 'LOBBY') return;

    if (
      (room.phase === 'INTERSTITIAL' ||
        room.phase === 'CHOOSE' ||
        room.phase === 'DRAW' ||
        room.phase === 'GUESS') &&
      room.deadlineAt !== null
    ) {
      const delay = Math.max(0, this.sealingDeadline(room) - Date.now());
      const expectedRev = room.revision;
      const expectedRound = room.roundId;
      const expectedStep = room.step;
      const expectedPhase = room.phase;
      const timer = setTimeout(() => {
        void this.handleDeadlineTick(room.roomId, expectedRound, expectedStep, expectedPhase, expectedRev);
      }, delay + 15);
      timer.unref?.();
      this.timers.set(room.roomId, timer);
    }

    if (room.phase === 'REVEAL' && room.revealAutoPlay) {
      const currentChainIdx = room.revealOrder[room.viewChainIndex];
      const chain = currentChainIdx !== undefined ? room.chains[currentChainIdx] : undefined;
      const isFinalComparison = chain ? room.viewStepIndex >= chain.entries.length - 1 : false;
      const interval = isFinalComparison ? room.revealAutoIntervalMs + 2500 : room.revealAutoIntervalMs;
      const expectedRev = room.revision;
      const timer = setTimeout(() => {
        void this.handleAutoRevealTick(room.roomId, expectedRev);
      }, interval);
      timer.unref?.();
      this.autoRevealTimers.set(room.roomId, timer);
    }
  }

  private async handleDeadlineTick(
    roomId: string,
    expectedRound: string,
    expectedStep: number,
    expectedPhase: string,
    expectedRev: number
  ): Promise<void> {
    try {
      await this.withLock(roomId, async () => {
        const room = await this.loadRoomUnsafe(roomId);
        if (!room || room.paused) return;
        if (
          room.roundId !== expectedRound ||
          room.step !== expectedStep ||
          room.phase !== expectedPhase ||
          room.revision !== expectedRev
        ) {
          return;
        }
        if (room.deadlineAt === null || Date.now() + 5 < this.sealingDeadline(room)) {
          this.syncTimers(room);
          return;
        }
        if (room.phase === 'INTERSTITIAL') {
          await this.enterNextActiveStepUnsafe(room);
        } else {
          await this.sealCurrentStepUnsafe(room, 'timeout');
        }
      });
    } catch (err) {
      console.error('Deadline tick failed for room', roomId, err instanceof Error ? err.message : err);
      const retry = setTimeout(() => {
        void this.handleDeadlineTick(roomId, expectedRound, expectedStep, expectedPhase, expectedRev);
      }, 1500);
      retry.unref?.();
    }
  }

  private async handleAutoRevealTick(roomId: string, expectedRev: number): Promise<void> {
    try {
      await this.withLock(roomId, async () => {
        const room = await this.loadRoomUnsafe(roomId);
        if (!room || room.paused || room.phase !== 'REVEAL' || !room.revealAutoPlay) return;
        if (room.revision !== expectedRev) return;
        this.advanceRevealUnsafe(room);
        room.revision++;
        await this.saveRoomUnsafe(room);
      });
    } catch {
      // Ignore transient timer race
    }
  }

  private async deleteRoomInternal(room: InternalRoom): Promise<void> {
    const t = this.timers.get(room.roomId);
    if (t) clearTimeout(t);
    this.timers.delete(room.roomId);
    const at = this.autoRevealTimers.get(room.roomId);
    if (at) clearTimeout(at);
    this.autoRevealTimers.delete(room.roomId);
    this.roomCache.delete(room.roomId);
    this.draftCache.delete(room.roomId);
    this.draftAssetCache.delete(room.roomId);
    this.roomCodeExpiryCache.delete(room.code);
    await this.store.deleteRoomFull(room.roomId, room.code);
    for (const l of this.listeners) l.onRoomClosed(room.roomId);
  }

  async sweepExpiredRooms(): Promise<number> {
    const now = Date.now();
    const expired = await this.store.listExpiredRoomIds(now);
    let count = 0;
    for (const item of expired) {
      await this.withLock(item.roomId, async () => {
        const t = this.timers.get(item.roomId);
        if (t) clearTimeout(t);
        this.timers.delete(item.roomId);
        this.roomCache.delete(item.roomId);
        this.draftCache.delete(item.roomId);
        this.draftAssetCache.delete(item.roomId);
        this.roomCodeExpiryCache.delete(item.code);
        await this.store.deleteRoomFull(item.roomId, item.code);
        for (const l of this.listeners) l.onRoomClosed(item.roomId);
        count++;
      });
    }
    return count;
  }

  private async reconcileExpiredDeadlineIfNeeded(room: InternalRoom): Promise<boolean> {
    if (
      !room.paused &&
      room.deadlineAt !== null &&
      Date.now() >= this.sealingDeadline(room) &&
      (room.phase === 'INTERSTITIAL' || room.phase === 'CHOOSE' || room.phase === 'DRAW' || room.phase === 'GUESS')
    ) {
      if (room.phase === 'INTERSTITIAL') {
        await this.enterNextActiveStepUnsafe(room);
      } else {
        await this.sealCurrentStepUnsafe(room, 'timeout');
      }
      return true;
    }
    return false;
  }

  async createRoom(baseUrl: string): Promise<{
    roomId: string;
    code: string;
    hostControlToken: string;
    displayOnlyToken: string;
    joinUrl: string;
    watchUrl: string;
    snapshot: TvSnapshot;
  }> {
    let code = generateRoomCode();
    for (let i = 0; i < 12; i++) {
      const existing = await this.store.getRoomIdByCode(code);
      if (!existing) break;
      code = generateRoomCode();
    }

    const roomId = `r_${crypto.randomBytes(9).toString('base64url')}`;
    const hostControlToken = generateOpaqueToken();
    const displayOnlyToken = generateOpaqueToken();
    const now = Date.now();

    const room: InternalRoom = {
      roomId,
      code,
      hostControlTokenHash: hashToken(hostControlToken),
      displayOnlyTokenHash: hashToken(displayOnlyToken),
      captainSeatId: null,
      phase: 'LOBBY',
      previousPhase: null,
      paused: false,
      roundId: `rd_${crypto.randomBytes(6).toString('base64url')}`,
      roundNumber: 0,
      revision: 1,
      createdAt: now,
      updatedAt: now,
      expiresAt: now + ROOM_IDLE_TTL_MS,
      settings: structuredClone(DEFAULT_SETTINGS),
      seats: [],
      roster: [],
      modeLocked: 'full_loop',
      totalSteps: 0,
      step: 0,
      interstitialNextPhase: null,
      deadlineAt: null,
      pausedRemainingMs: null,
      extendedThisStep: false,
      usedPromptIdsPrevRound: [],
      usedPromptIdsCurrentRound: [],
      starters: {},
      chains: [],
      stepSubmissions: {},
      revealOrder: [],
      viewChainIndex: 0,
      viewStepIndex: 0,
      maxDisclosedChainIndex: -1,
      maxDisclosedStepIndex: -1,
      revealAutoPlay: false,
      revealAutoIntervalMs: 5000,
      awardsSkipped: false,
      awardVotes: { biggest_detour: {}, great_doodle: {}, best_guess: {} },
      reclaimRequests: [],
    };

    await this.saveRoomUnsafe(room);
    const origin = baseUrl.replace(/\/$/, '');
    return {
      roomId,
      code,
      hostControlToken,
      displayOnlyToken,
      joinUrl: `${origin}/j/${code}`,
      watchUrl: `${origin}/watch/${code}#display=${displayOnlyToken}`,
      snapshot: this.buildTvSnapshot(room, 'tv_host'),
    };
  }

  async lookupByCode(rawCode: string): Promise<{
    exists: boolean;
    roomId?: string;
    code?: string;
    phase?: string;
    playerCount?: number;
    maxPlayers: number;
    full?: boolean;
    rejoinableSeats?: Array<{ seatId: string; nickname: string; avatarId: AvatarId }>;
  }> {
    const code = normalizeRoomCode(rawCode);
    if (code.length !== 6) return { exists: false, maxPlayers: MAX_PLAYERS };
    const roomId = await this.store.getRoomIdByCode(code);
    if (!roomId) return { exists: false, maxPlayers: MAX_PLAYERS };
    const room = await this.loadRoomUnsafe(roomId);
    if (!room || room.phase === 'CLOSED') return { exists: false, maxPlayers: MAX_PLAYERS };
    const activeCount = room.seats.filter((s) => !s.left && !s.kicked).length;
    const activeHumans = room.seats.filter((s) => !s.isBot && !s.left && !s.kicked).length;
    const rejoinableSeats = room.seats
      .filter((s) => !s.isBot && !s.kicked && (!s.connected || s.left))
      .map((s) => ({
        seatId: s.seatId,
        nickname: s.nickname,
        avatarId: s.avatarId,
      }));
    return {
      exists: true,
      roomId: room.roomId,
      code: room.code,
      phase: room.phase,
      playerCount: activeCount,
      maxPlayers: MAX_PLAYERS,
      full: activeHumans >= MAX_PLAYERS,
      rejoinableSeats,
    };
  }

  async joinRoom(
    rawCode: string,
    rawNickname: string,
    rawAvatarId: string
  ): Promise<{ roomId: string; seatId: string; seatToken: string; snapshot: PlayerSnapshot }> {
    const code = normalizeRoomCode(rawCode);
    const roomId = await this.store.getRoomIdByCode(code);
    if (!roomId) {
      throw new RoomError(404, 'ROOM_NOT_FOUND', 'Room code not found. Check the TV screen and try again.');
    }
    return this.withLock(roomId, async () => {
      const room = await this.loadRoomUnsafe(roomId);
      if (!room || room.phase === 'CLOSED') {
        throw new RoomError(404, 'ROOM_CLOSED', 'That room has ended.');
      }
      await this.reconcileExpiredDeadlineIfNeeded(room);

      const occupyingHumans = room.seats.filter((s) => !s.isBot && !s.left && !s.kicked);
      if (occupyingHumans.length >= MAX_PLAYERS) {
        throw new RoomError(409, 'ROOM_FULL', 'Room is full (8/8 players).');
      }

      const occupyingSeats = room.seats.filter((s) => !s.left && !s.kicked);
      const baseNickname = sanitizePlainText(rawNickname, 20);
      if (!baseNickname) {
        throw new RoomError(400, 'INVALID_NICKNAME', 'Please enter a nickname (1–20 characters).');
      }
      const nickname = disambiguateNickname(
        baseNickname,
        occupyingSeats.map((s) => s.nickname)
      );
      const avatarId: AvatarId = VALID_AVATARS.has(rawAvatarId as AvatarId)
        ? (rawAvatarId as AvatarId)
        : 'crayon';

      const seatId = `s_${crypto.randomBytes(6).toString('base64url')}`;
      const seatToken = generateOpaqueToken();
      const waitingForNextGame = room.phase !== 'LOBBY';
      const now = Date.now();
      const seat: InternalSeat = {
        seatId,
        seatTokenHash: hashToken(seatToken),
        nickname,
        baseNickname,
        avatarId,
        connected: true,
        ready: false,
        waitingForNextGame,
        left: false,
        kicked: false,
        joinOrder: room.seats.length + 1,
        lastSeenAt: now,
      };
      room.seats.push(seat);
      this.syncBotSeatsUnsafe(room);

      if (!room.captainSeatId) {
        const eligible = room.seats.find((s) => !s.isBot && !s.left && !s.kicked && !s.waitingForNextGame);
        if (eligible) room.captainSeatId = eligible.seatId;
      }

      const prevRev = room.revision;
      room.revision++;
      await this.saveRoomUnsafe(room, prevRev);
      return {
        roomId: room.roomId,
        seatId,
        seatToken,
        snapshot: this.buildPlayerSnapshot(room, seat),
      };
    });
  }

  authenticateToken(room: InternalRoom, token: string): CallerAuth | null {
    if (!token || token.length < 16) return null;
    const h = hashToken(token);
    if (timingSafeEqualStr(h, room.hostControlTokenHash)) {
      return { role: 'tv_host', roomId: room.roomId };
    }
    if (timingSafeEqualStr(h, room.displayOnlyTokenHash)) {
      return { role: 'display_only', roomId: room.roomId };
    }
    for (const seat of room.seats) {
      if (timingSafeEqualStr(h, seat.seatTokenHash)) {
        if (seat.kicked || seat.left) return null;
        return {
          role: 'player',
          roomId: room.roomId,
          seatId: seat.seatId,
          isCaptain: room.captainSeatId === seat.seatId,
        };
      }
    }
    return null;
  }

  async resolveAuth(roomId: string, token: string): Promise<{ room: InternalRoom; auth: CallerAuth }> {
    const room = await this.loadRoomUnsafe(roomId);
    if (!room || room.phase === 'CLOSED') {
      throw new RoomError(404, 'ROOM_NOT_FOUND', 'Room not found or ended.');
    }
    const auth = this.authenticateToken(room, token);
    if (!auth) {
      throw new RoomError(401, 'UNAUTHORIZED', 'Session expired or revoked.');
    }
    return { room, auth };
  }

  async rejoin(roomId: string, token: string): Promise<{
    snapshot: TvSnapshot | PlayerSnapshot;
    draft: DraftRecord | null;
  }> {
    return this.withLock(roomId, async () => {
      const { room, auth } = await this.resolveAuth(roomId, token);
      await this.reconcileExpiredDeadlineIfNeeded(room);
      if (auth.role === 'player') {
        const seat = room.seats.find((s) => s.seatId === auth.seatId)!;
        const wasOffline = !seat.connected;
        seat.connected = true;
        seat.lastSeenAt = Date.now();
        if (wasOffline) {
          for (const l of this.listeners) l.onRoomUpdated(room);
        }
        const draft = await this.getOwnDraftUnsafe(room, seat.seatId);
        return { snapshot: this.buildPlayerSnapshot(room, seat), draft };
      }
      return { snapshot: this.buildTvSnapshot(room, auth.role), draft: null };
    });
  }

  async setSeatConnected(roomId: string, seatId: string, connected: boolean): Promise<void> {
    // Ephemeral presence stays strictly in memory (zero Firestore write / zero lock stall!)
    const room = this.roomCache.get(roomId);
    if (!room || room.phase === 'CLOSED') return;
    const seat = room.seats.find((s) => s.seatId === seatId);
    if (!seat || seat.left || seat.kicked) return;
    if (seat.connected === connected) return;
    seat.connected = connected;
    seat.lastSeenAt = Date.now();
    for (const l of this.listeners) l.onRoomUpdated(room);
  }

  async requestSeatReclaim(
    rawCode: string,
    seatId: string
  ): Promise<{ roomId: string; requestId: string; nickname: string; avatarId: AvatarId }> {
    const code = normalizeRoomCode(rawCode);
    const roomId = await this.store.getRoomIdByCode(code);
    if (!roomId) {
      throw new RoomError(404, 'ROOM_NOT_FOUND', 'Room code not found.');
    }
    return this.withLock(roomId, async () => {
      const room = await this.loadRoomUnsafe(roomId);
      if (!room || room.phase === 'CLOSED') {
        throw new RoomError(404, 'ROOM_CLOSED', 'That room has ended.');
      }
      const seat = room.seats.find((s) => s.seatId === seatId && !s.kicked);
      if (!seat || seat.isBot) {
        throw new RoomError(404, 'SEAT_NOT_FOUND', 'That player seat is not available to reclaim.');
      }
      if (!room.reclaimRequests) room.reclaimRequests = [];
      // Reuse existing pending request for the same seat to prevent spam
      const existing = room.reclaimRequests.find((r) => r.seatId === seat.seatId);
      if (existing) {
        return {
          roomId: room.roomId,
          requestId: existing.requestId,
          nickname: seat.nickname,
          avatarId: seat.avatarId,
        };
      }
      const requestId = `req_${crypto.randomBytes(8).toString('base64url')}`;
      room.reclaimRequests.push({
        requestId,
        seatId: seat.seatId,
        nickname: seat.nickname,
        avatarId: seat.avatarId,
        requestedAt: Date.now(),
      });
      // Keep bounded list
      if (room.reclaimRequests.length > 12) {
        room.reclaimRequests = room.reclaimRequests.slice(-12);
      }
      for (const l of this.listeners) l.onRoomUpdated(room);
      return {
        roomId: room.roomId,
        requestId,
        nickname: seat.nickname,
        avatarId: seat.avatarId,
      };
    });
  }

  async pollReclaimStatus(
    roomId: string,
    requestId: string
  ): Promise<{
    status: 'pending' | 'approved' | 'denied';
    seatId?: string;
    seatToken?: string;
    snapshot?: PlayerSnapshot;
    draft?: DraftRecord | null;
  }> {
    this.pruneReclaimPickups();
    const pickup = this.reclaimPickups.get(requestId);
    if (pickup && pickup.roomId === roomId) {
      if (pickup.status === 'denied') {
        this.reclaimPickups.delete(requestId);
        return { status: 'denied' };
      }
      if (pickup.status === 'approved' && pickup.seatToken) {
        const token = pickup.seatToken;
        // Consume one-time token immediately on pickup
        this.reclaimPickups.delete(requestId);
        const room = await this.loadRoomUnsafe(roomId);
        const seat = room?.seats.find((s) => s.seatId === pickup.seatId);
        if (!room || !seat) {
          return { status: 'denied' };
        }
        const draft = await this.getOwnDraftUnsafe(room, seat.seatId);
        return {
          status: 'approved',
          seatId: seat.seatId,
          seatToken: token,
          snapshot: this.buildPlayerSnapshot(room, seat),
          draft,
        };
      }
    }
    const room = await this.loadRoomUnsafe(roomId);
    if (!room || room.phase === 'CLOSED') {
      return { status: 'denied' };
    }
    const stillPending = (room.reclaimRequests ?? []).some((r) => r.requestId === requestId);
    return { status: stillPending ? 'pending' : 'denied' };
  }

  async getSnapshotForAuth(room: InternalRoom, auth: CallerAuth): Promise<TvSnapshot | PlayerSnapshot> {
    if (auth.role === 'player') {
      const seat = room.seats.find((s) => s.seatId === auth.seatId);
      if (!seat) throw new RoomError(401, 'UNAUTHORIZED', 'Seat not found.');
      return this.buildPlayerSnapshot(room, seat);
    }
    return this.buildTvSnapshot(room, auth.role);
  }

  async getOwnDraft(roomId: string, token: string): Promise<DraftRecord | null> {
    const { room, auth } = await this.resolveAuth(roomId, token);
    if (auth.role !== 'player') return null;
    return this.getOwnDraftUnsafe(room, auth.seatId);
  }

  private async getOwnDraftUnsafe(room: InternalRoom, seatId: string): Promise<DraftRecord | null> {
    const cached = this.draftCache.get(room.roomId)?.get(seatId);
    const draft = cached ?? (await this.store.getDraft(room.roomId, seatId));
    if (!draft) return null;
    if (draft.roundId !== room.roundId || draft.step !== room.step) return null;
    return draft;
  }

  async saveDraft(
    roomId: string,
    token: string,
    body: {
      roundId: string;
      step: number;
      type: 'draw' | 'guess';
      draftRevision?: number;
      text?: string;
      ops?: unknown;
      imageBase64?: string;
      imageMime?: string;
    }
  ): Promise<{ ok: true; draftRevision: number; savedAt: number; assetId?: string }> {
    return this.withLock(roomId, async () => {
      const { room, auth } = await this.resolveAuth(roomId, token);
      await this.reconcileExpiredDeadlineIfNeeded(room);
      if (auth.role !== 'player') {
        throw new RoomError(403, 'FORBIDDEN', 'Only players save drafts.');
      }
      const seat = room.seats.find((s) => s.seatId === auth.seatId)!;
      if (seat.waitingForNextGame || !room.roster.includes(seat.seatId)) {
        throw new RoomError(403, 'WAITING_NEXT_ROUND', 'You are waiting for the next game.');
      }
      if (room.paused) {
        throw new RoomError(409, 'PAUSED', 'Game is paused. Draft editing is disabled while paused.');
      }
      if (body.roundId !== room.roundId || body.step !== room.step) {
        throw new RoomError(409, 'STALE_STEP', 'That step has already closed.');
      }
      const expectedType = stepTypeForStep(room.step);
      if (body.type !== expectedType || (room.phase !== 'DRAW' && room.phase !== 'GUESS')) {
        throw new RoomError(409, 'INVALID_PHASE', 'Draft does not match the active phase.');
      }
      if (room.stepSubmissions[seat.seatId]) {
        throw new RoomError(409, 'ALREADY_LOCKED', 'You already locked this step.');
      }

      const prev = await this.getOwnDraftUnsafe(room, seat.seatId);
      const nextRev = (prev?.draftRevision ?? 0) + 1;
      const now = Date.now();
      const draft: DraftRecord = {
        roomId: room.roomId,
        seatId: seat.seatId,
        roundId: room.roundId,
        step: room.step,
        type: expectedType,
        draftRevision: nextRev,
        updatedAt: now,
      };

      let assetId: string | undefined;
      if (expectedType === 'guess') {
        const clean = sanitizePlainText(body.text ?? '', MAX_GUESS_LENGTH);
        draft.text = clean;
        draft.hasInk = clean.length > 0;
      } else {
        let opsValidHasInk = false;
        if (body.ops !== undefined) {
          const opsCheck = validateStrokeOps(body.ops);
          if (!opsCheck.ok) {
            throw new RoomError(400, 'INVALID_OPS', opsCheck.message);
          }
          draft.ops = opsCheck.ops;
          opsValidHasInk = opsCheck.hasInk;
        }
        if (body.imageBase64) {
          const rawBuf = Buffer.from(body.imageBase64, 'base64');
          const check = validateSubmittedImage(rawBuf, body.imageMime);
          if (!check.ok) {
            throw new RoomError(400, check.code, check.message);
          }
          assetId = `ad_${seat.seatId}_${room.step}`;
          const assetMeta = {
            assetId,
            roomId: room.roomId,
            roundId: room.roundId,
            step: room.step,
            seatId: seat.seatId,
            mime: check.mime,
            sizeBytes: rawBuf.length,
            createdAt: now,
            isDraft: true,
          };
          let roomDraftAssets = this.draftAssetCache.get(room.roomId);
          if (!roomDraftAssets) {
            roomDraftAssets = new Map();
            this.draftAssetCache.set(room.roomId, roomDraftAssets);
          }
          roomDraftAssets.set(assetId, { meta: assetMeta, bytes: Buffer.from(rawBuf) });
          if (this.store.kind !== 'firestore') {
            await this.store.saveAsset(room.roomId, assetId, assetMeta, rawBuf);
          }
          draft.assetId = assetId;
          draft.hasInk = !check.isBlank || opsValidHasInk;
        } else {
          draft.assetId = prev?.assetId;
          draft.hasInk = opsValidHasInk || Boolean(prev?.hasInk);
        }
      }

      let roomDrafts = this.draftCache.get(room.roomId);
      if (!roomDrafts) {
        roomDrafts = new Map();
        this.draftCache.set(room.roomId, roomDrafts);
      }
      roomDrafts.set(seat.seatId, draft);
      if (this.store.kind !== 'firestore') {
        await this.store.saveDraft(room.roomId, seat.seatId, draft);
      }
      return { ok: true, draftRevision: nextRev, savedAt: now, assetId };
    });
  }

  async performAction(
    roomId: string,
    token: string,
    action: Record<string, unknown>
  ): Promise<{ ok: true; snapshot: TvSnapshot | PlayerSnapshot; extra?: Record<string, unknown> }> {
    return this.withLock(roomId, async () => {
      const { room, auth } = await this.resolveAuth(roomId, token);
      await this.reconcileExpiredDeadlineIfNeeded(room);
      const kind = String(action.type ?? '');
      const canControl = auth.role === 'tv_host' || (auth.role === 'player' && auth.isCaptain);
      const prevRev = room.revision;

      const requireHost = () => {
        if (!canControl) {
          throw new RoomError(403, 'FORBIDDEN', 'Only the TV host or room captain can do that.');
        }
      };
      const requirePlayer = (): InternalSeat => {
        if (auth.role !== 'player') {
          throw new RoomError(403, 'FORBIDDEN', 'Only players can perform this action.');
        }
        return room.seats.find((s) => s.seatId === auth.seatId)!;
      };

      let extra: Record<string, unknown> | undefined;

      switch (kind) {
        case 'ready': {
          const seat = requirePlayer();
          if (room.phase !== 'LOBBY') {
            throw new RoomError(409, 'INVALID_PHASE', 'Ready can only change in the lobby.');
          }
          seat.ready = Boolean(action.ready);
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'leave': {
          const seat = requirePlayer();
          seat.left = true;
          seat.connected = false;
          seat.ready = false;
          seat.seatTokenHash = hashToken(generateOpaqueToken()); // revoke old token
          this.electCaptainIfNeeded(room, seat.seatId);
          this.syncBotSeatsUnsafe(room);
          for (const l of this.listeners) l.onSeatKicked(room.roomId, seat.seatId);
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'updateSettings': {
          requireHost();
          if (room.phase !== 'LOBBY') {
            throw new RoomError(409, 'SETTINGS_LOCKED', 'Settings are locked while a game is active.');
          }
          const s = (action.settings ?? {}) as Partial<RoomSettings>;
          if (s.mode && ['full_loop', 'extended_loop', 'two_player'].includes(s.mode)) {
            room.settings.mode = s.mode;
          }
          if (s.tempo && ['quick', 'standard', 'relaxed', 'untimed'].includes(s.tempo)) {
            room.settings.tempo = s.tempo;
          }
          if (typeof s.fillWithBots === 'boolean') {
            room.settings.fillWithBots = s.fillWithBots;
          }
          if (
            s.promptPack &&
            ['classic', 'quickdraw', 'mixed', 'animals', 'everyday', 'food', 'travel', 'winter', 'custom'].includes(s.promptPack)
          ) {
            room.settings.promptPack = s.promptPack;
          }
          if (s.difficulty && ['family', 'absurd'].includes(s.difficulty)) {
            room.settings.difficulty = s.difficulty;
          }
          if (typeof s.allowCustomStarters === 'boolean') {
            room.settings.allowCustomStarters = s.allowCustomStarters;
          }
          if (Array.isArray(s.customPrompts)) {
            room.settings.customPrompts = s.customPrompts
              .map((p) => sanitizePlainText(p, MAX_CUSTOM_PROMPT_LENGTH))
              .filter((p) => p.length > 0)
              .slice(0, 64);
          }
          this.syncBotSeatsUnsafe(room);
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'start': {
          requireHost();
          if (room.phase !== 'LOBBY') {
            throw new RoomError(409, 'INVALID_PHASE', 'Game is already in progress.');
          }
          await this.startRoundUnsafe(room);
          break;
        }

        case 'reroll': {
          const seat = requirePlayer();
          if (room.phase !== 'CHOOSE' || room.paused) {
            throw new RoomError(409, 'INVALID_PHASE', 'Cannot reroll right now.');
          }
          const st = room.starters[seat.seatId];
          if (!st || room.stepSubmissions[seat.seatId]) {
            throw new RoomError(409, 'ALREADY_LOCKED', 'Starter already locked.');
          }
          if (st.rerollUsed) {
            throw new RoomError(409, 'REROLL_USED', 'You already used your one reroll.');
          }
          const hasBots = this.roomHasActiveBots(room);
          const fresh = hasBots
            ? this.dealBalancedQuickDrawChoices(
                [seat.seatId],
                [...room.usedPromptIdsPrevRound, ...room.usedPromptIdsCurrentRound],
                3
              ).bySeat[seat.seatId]
            : rerollStarterChoices(
                loadPromptPack(
                  room.settings.promptPack,
                  room.settings.difficulty,
                  room.settings.customPrompts
                ),
                [...room.usedPromptIdsPrevRound, ...room.usedPromptIdsCurrentRound],
                this.rng,
                3
              );
          st.choices = fresh;
          st.rerollUsed = true;
          for (const c of fresh) room.usedPromptIdsCurrentRound.push(c.id);
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'submitPrompt': {
          const seat = requirePlayer();
          if (action.roundId !== room.roundId || Number(action.step) !== 0) {
            throw new RoomError(409, 'STALE_STEP', 'That starter step has already closed.');
          }
          if (room.phase !== 'CHOOSE' || room.paused) {
            throw new RoomError(409, 'INVALID_PHASE', 'Starter choices are not open right now.');
          }
          const existing = room.stepSubmissions[seat.seatId];
          if (existing) {
            extra = { duplicate: true, entryId: existing.entryId };
            break;
          }
          const st = room.starters[seat.seatId];
          if (!st) throw new RoomError(403, 'NOT_IN_ROUND', 'You are waiting for the next game.');

          let chosenText = '';
          if (typeof action.customText === 'string' && action.customText.trim().length > 0) {
            if (this.roomHasActiveBots(room) || !room.settings.allowCustomStarters) {
              throw new RoomError(
                403,
                'CUSTOM_DISABLED',
                this.roomHasActiveBots(room)
                  ? 'Custom starters are off when Quick, Draw! bots are playing.'
                  : 'Custom starter phrases are turned off.'
              );
            }
            chosenText = sanitizePlainText(action.customText, MAX_CUSTOM_PROMPT_LENGTH);
          } else if (typeof action.promptId === 'string') {
            const match = st.choices.find((c) => c.id === action.promptId);
            if (!match) {
              throw new RoomError(400, 'INVALID_PROMPT', 'Prompt choice not found in your hand.');
            }
            chosenText = match.text;
            st.selectedPromptId = match.id;
          }
          if (!chosenText) {
            throw new RoomError(400, 'EMPTY_PROMPT', 'Choose or write a starter phrase first.');
          }

          await this.recordEntryUnsafe(room, seat.seatId, {
            status: 'submitted',
            isRecovery: false,
            text: chosenText,
          });
          await this.maybeSealIfAllSubmittedUnsafe(room);
          break;
        }

        case 'submitGuess': {
          const seat = requirePlayer();
          if (action.roundId !== room.roundId || Number(action.step) !== room.step) {
            throw new RoomError(409, 'STALE_STEP', 'That guess step has already closed.');
          }
          if (room.phase !== 'GUESS' || room.paused) {
            throw new RoomError(409, 'INVALID_PHASE', 'Guessing is not open right now.');
          }
          const existing = room.stepSubmissions[seat.seatId];
          if (existing) {
            extra = { duplicate: true, entryId: existing.entryId };
            break;
          }
          const text = sanitizePlainText(action.text ?? '', MAX_GUESS_LENGTH);
          const explicitBlank = Boolean(action.explicitBlank);
          if (!text && !explicitBlank) {
            throw new RoomError(400, 'BLANK_CONFIRM_REQUIRED', 'Submit blank requires confirmation.');
          }
          if (!text) {
            await this.recordEntryUnsafe(room, seat.seatId, {
              status: 'skipped',
              skipReason: 'explicit_blank',
              isRecovery: false,
              text: 'Skipped (left blank)',
            });
          } else {
            await this.recordEntryUnsafe(room, seat.seatId, {
              status: 'submitted',
              isRecovery: false,
              text,
            });
          }
          await this.maybeSealIfAllSubmittedUnsafe(room);
          break;
        }

        case 'submitDraw': {
          const seat = requirePlayer();
          if (action.roundId !== room.roundId || Number(action.step) !== room.step) {
            throw new RoomError(409, 'STALE_STEP', 'That drawing step has already closed.');
          }
          if (room.phase !== 'DRAW' || room.paused) {
            throw new RoomError(409, 'INVALID_PHASE', 'Drawing is not open right now.');
          }
          const existing = room.stepSubmissions[seat.seatId];
          if (existing) {
            extra = { duplicate: true, entryId: existing.entryId };
            break;
          }
          const explicitBlank = Boolean(action.explicitBlank);
          if (explicitBlank) {
            await this.recordEntryUnsafe(room, seat.seatId, {
              status: 'skipped',
              skipReason: 'explicit_blank',
              isRecovery: false,
              text: 'Skipped (left blank)',
            });
            await this.maybeSealIfAllSubmittedUnsafe(room);
            break;
          }

          let finalBuf: Buffer | null = null;
          let finalMime: 'image/png' | 'image/webp' = 'image/png';
          let isBlank = true;

          if (typeof action.imageBase64 === 'string' && action.imageBase64.length > 0) {
            finalBuf = Buffer.from(action.imageBase64, 'base64');
            const check = validateSubmittedImage(
              finalBuf,
              typeof action.imageMime === 'string' ? action.imageMime : undefined
            );
            if (!check.ok) {
              throw new RoomError(400, check.code, check.message);
            }
            finalMime = check.mime;
            isBlank = check.isBlank;
          } else {
            const draft = await this.getOwnDraftUnsafe(room, seat.seatId);
            if (draft?.assetId) {
              const stored = await this.store.getAsset(room.roomId, draft.assetId);
              if (stored) {
                const check = validateSubmittedImage(stored.bytes, stored.meta.mime);
                if (check.ok) {
                  finalBuf = stored.bytes;
                  finalMime = check.mime;
                  isBlank = check.isBlank;
                }
              }
            }
          }

          if (!finalBuf || isBlank) {
            throw new RoomError(400, 'BLANK_CONFIRM_REQUIRED', 'Your drawing is blank. Confirm to submit blank.');
          }

          const assetId = `a_${room.roundId}_${room.step}_${seat.seatId}_${crypto.randomBytes(3).toString('hex')}`;
          await this.store.saveAsset(
            room.roomId,
            assetId,
            {
              assetId,
              roomId: room.roomId,
              roundId: room.roundId,
              step: room.step,
              seatId: seat.seatId,
              mime: finalMime,
              sizeBytes: finalBuf.length,
              createdAt: Date.now(),
              isDraft: false,
            },
            finalBuf
          );

          await this.recordEntryUnsafe(room, seat.seatId, {
            status: 'submitted',
            isRecovery: false,
            assetId,
            assetMime: finalMime,
          });
          await this.maybeSealIfAllSubmittedUnsafe(room);
          break;
        }

        case 'pause': {
          requireHost();
          if (room.paused) break;
          if (!['CHOOSE', 'DRAW', 'GUESS', 'INTERSTITIAL', 'REVEAL'].includes(room.phase)) {
            throw new RoomError(409, 'INVALID_PHASE', 'Nothing active to pause.');
          }
          room.paused = true;
          room.previousPhase = room.phase;
          room.pausedRemainingMs =
            room.deadlineAt !== null ? Math.max(0, room.deadlineAt - Date.now()) : null;
          room.deadlineAt = null;
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'resume': {
          requireHost();
          if (!room.paused) break;
          room.paused = false;
          if (room.pausedRemainingMs !== null) {
            room.deadlineAt = Date.now() + room.pausedRemainingMs;
            room.pausedRemainingMs = null;
          }
          room.previousPhase = null;
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          if (['CHOOSE', 'DRAW', 'GUESS'].includes(room.phase) && this.roomHasActiveBots(room)) {
            this.scheduleBotSubmissions(room.roomId, room.roundId, room.step);
          }
          break;
        }

        case 'extendStep': {
          requireHost();
          if (!['CHOOSE', 'DRAW', 'GUESS'].includes(room.phase)) {
            throw new RoomError(409, 'INVALID_PHASE', 'No timed step is active.');
          }
          if (room.extendedThisStep) {
            throw new RoomError(409, 'ALREADY_EXTENDED', 'This step was already extended once.');
          }
          if (room.deadlineAt === null && room.pausedRemainingMs === null) {
            throw new RoomError(409, 'UNTIMED', 'No timer is active.');
          }
          if (room.paused && room.pausedRemainingMs !== null) {
            room.pausedRemainingMs += STEP_EXTENSION_MS;
          } else if (room.deadlineAt !== null) {
            room.deadlineAt += STEP_EXTENSION_MS;
          }
          room.extendedThisStep = true;
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'finishStep': {
          requireHost();
          if (room.phase === 'INTERSTITIAL') {
            await this.enterNextActiveStepUnsafe(room);
            break;
          }
          if (!['CHOOSE', 'DRAW', 'GUESS'].includes(room.phase)) {
            throw new RoomError(409, 'INVALID_PHASE', 'No active step to finish.');
          }
          await this.sealCurrentStepUnsafe(room, 'host_finish');
          break;
        }

        case 'kick': {
          requireHost();
          const targetId = String(action.seatId ?? '');
          const target = room.seats.find((s) => s.seatId === targetId);
          if (!target || target.kicked) {
            throw new RoomError(404, 'SEAT_NOT_FOUND', 'Player seat not found.');
          }
          if (target.isBot) {
            throw new RoomError(400, 'BOT_SEAT', 'Turn off Quick, Draw! bots to remove bot players.');
          }
          target.kicked = true;
          target.connected = false;
          target.ready = false;
          target.seatTokenHash = hashToken(generateOpaqueToken());
          if (room.reclaimRequests) {
            room.reclaimRequests = room.reclaimRequests.filter((r) => r.seatId !== target.seatId);
          }
          this.electCaptainIfNeeded(room, target.seatId);
          this.syncBotSeatsUnsafe(room);
          for (const l of this.listeners) l.onSeatKicked(room.roomId, target.seatId);
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'restoreSeat': {
          requireHost();
          const targetId = String(action.seatId ?? '');
          const target = room.seats.find((s) => s.seatId === targetId);
          if (!target || target.kicked || target.isBot) {
            throw new RoomError(404, 'SEAT_NOT_FOUND', 'Cannot restore that seat.');
          }
          if (target.left) {
            const activeHumans = room.seats.filter((s) => !s.isBot && !s.left && !s.kicked).length;
            if (activeHumans >= MAX_PLAYERS) {
              throw new RoomError(409, 'ROOM_FULL', 'Room is currently full.');
            }
          }
          const recoveryToken = generateOpaqueToken();
          target.left = false;
          target.seatTokenHash = hashToken(recoveryToken);
          if (room.reclaimRequests) {
            room.reclaimRequests = room.reclaimRequests.filter((r) => r.seatId !== target.seatId);
          }
          this.syncBotSeatsUnsafe(room);
          for (const l of this.listeners) l.onSeatKicked(room.roomId, target.seatId);
          extra = { seatId: target.seatId, seatToken: recoveryToken, nickname: target.nickname };
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'approveReclaim': {
          requireHost();
          const requestId = String(action.requestId ?? '');
          const reqItem = (room.reclaimRequests ?? []).find((r) => r.requestId === requestId);
          if (!reqItem) {
            throw new RoomError(404, 'REQUEST_NOT_FOUND', 'Rejoin request is no longer pending.');
          }
          const target = room.seats.find((s) => s.seatId === reqItem.seatId && !s.kicked && !s.isBot);
          if (!target) {
            room.reclaimRequests = (room.reclaimRequests ?? []).filter((r) => r.requestId !== requestId);
            throw new RoomError(404, 'SEAT_NOT_FOUND', 'Player seat no longer available.');
          }
          if (target.left) {
            const activeHumans = room.seats.filter((s) => !s.isBot && !s.left && !s.kicked).length;
            if (activeHumans >= MAX_PLAYERS) {
              throw new RoomError(409, 'ROOM_FULL', 'Room is currently full.');
            }
          }
          const freshToken = generateOpaqueToken();
          target.left = false;
          target.connected = true;
          target.lastSeenAt = Date.now();
          target.seatTokenHash = hashToken(freshToken);
          this.syncBotSeatsUnsafe(room);
          for (const l of this.listeners) l.onSeatKicked(room.roomId, target.seatId);
          room.reclaimRequests = (room.reclaimRequests ?? []).filter((r) => r.seatId !== target.seatId);
          this.reclaimPickups.set(requestId, {
            roomId: room.roomId,
            seatId: target.seatId,
            status: 'approved',
            seatToken: freshToken,
            expiresAt: Date.now() + RECLAIM_TOKEN_TTL_MS,
          });
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'denyReclaim': {
          requireHost();
          const requestId = String(action.requestId ?? '');
          room.reclaimRequests = (room.reclaimRequests ?? []).filter((r) => r.requestId !== requestId);
          this.reclaimPickups.set(requestId, {
            roomId: room.roomId,
            seatId: '',
            status: 'denied',
            expiresAt: Date.now() + 60_000,
          });
          for (const l of this.listeners) l.onRoomUpdated(room);
          break;
        }

        case 'transferHost': {
          requireHost();
          const targetId = String(action.seatId ?? '');
          const target = room.seats.find((s) => s.seatId === targetId && !s.isBot && !s.left && !s.kicked);
          if (!target) {
            throw new RoomError(404, 'SEAT_NOT_FOUND', 'Eligible player not found.');
          }
          room.captainSeatId = target.seatId;
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'revealNext': {
          requireHost();
          if (room.phase !== 'REVEAL') throw new RoomError(409, 'INVALID_PHASE', 'Not in reveal phase.');
          this.advanceRevealUnsafe(room);
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'revealPrev': {
          requireHost();
          if (room.phase !== 'REVEAL') throw new RoomError(409, 'INVALID_PHASE', 'Not in reveal phase.');
          if (room.viewStepIndex > 0) {
            room.viewStepIndex--;
          } else if (room.viewChainIndex > 0) {
            room.viewChainIndex--;
            const prevChainIdx = room.revealOrder[room.viewChainIndex];
            room.viewStepIndex = Math.max(0, (room.chains[prevChainIdx]?.entries.length ?? 1) - 1);
          }
          // Note: NEVER decreases maxDisclosedChainIndex or maxDisclosedStepIndex!
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'revealNextChain': {
          requireHost();
          if (room.phase !== 'REVEAL') throw new RoomError(409, 'INVALID_PHASE', 'Not in reveal phase.');
          if (room.viewChainIndex < room.revealOrder.length - 1) {
            room.viewChainIndex++;
            room.viewStepIndex = 0;
            this.updateDisclosureBoundaryUnsafe(room);
          } else {
            room.phase = 'AWARDS';
            room.revealAutoPlay = false;
          }
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'revealSkipChain': {
          requireHost();
          if (room.phase !== 'REVEAL') throw new RoomError(409, 'INVALID_PHASE', 'Not in reveal phase.');
          // Unlock rest of current chain before skipping or go straight to next chain
          if (room.viewChainIndex < room.revealOrder.length - 1) {
            room.viewChainIndex++;
            room.viewStepIndex = 0;
            this.updateDisclosureBoundaryUnsafe(room);
          } else {
            room.phase = 'AWARDS';
            room.revealAutoPlay = false;
          }
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'revealToggleAuto': {
          requireHost();
          if (room.phase !== 'REVEAL') throw new RoomError(409, 'INVALID_PHASE', 'Not in reveal phase.');
          room.revealAutoPlay = typeof action.autoPlay === 'boolean' ? action.autoPlay : !room.revealAutoPlay;
          if (typeof action.intervalMs === 'number' && action.intervalMs >= 3000 && action.intervalMs <= 10000) {
            room.revealAutoIntervalMs = Math.round(action.intervalMs);
          }
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'revealHide': {
          requireHost();
          const entryId = typeof action.entryId === 'string' ? action.entryId : '';
          const chainId = typeof action.chainId === 'string' ? action.chainId : '';
          const hidden = action.hidden !== false;
          if (chainId) {
            const chain = room.chains.find((c) => c.chainId === chainId);
            if (!chain) throw new RoomError(404, 'CHAIN_NOT_FOUND', 'Chain not found.');
            chain.hidden = hidden;
          } else if (entryId) {
            let found = false;
            for (const c of room.chains) {
              const e = c.entries.find((en) => en.entryId === entryId);
              if (e) {
                e.hidden = hidden;
                found = true;
                break;
              }
            }
            if (!found) throw new RoomError(404, 'ENTRY_NOT_FOUND', 'Entry not found.');
          } else {
            throw new RoomError(400, 'INVALID_TARGET', 'Specify chainId or entryId to hide.');
          }
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'react': {
          const seat = requirePlayer();
          if (seat.waitingForNextGame) throw new RoomError(403, 'WAITING_NEXT_ROUND', 'Not in this round.');
          if (!['REVEAL', 'GALLERY', 'AWARDS'].includes(room.phase)) {
            throw new RoomError(409, 'INVALID_PHASE', 'Reactions are only available during reveal.');
          }
          const entryId = String(action.entryId ?? '');
          const reaction = String(action.reaction ?? '') as ReactionType;
          if (!['laugh', 'nailed_it', 'unexpected', 'brilliant_art'].includes(reaction)) {
            throw new RoomError(400, 'INVALID_REACTION', 'Unknown reaction type.');
          }
          let targetEntry: InternalEntry | null = null;
          let targetRevealPos = -1;
          for (const chain of room.chains) {
            const e = chain.entries.find((en) => en.entryId === entryId);
            if (e) {
              targetEntry = e;
              targetRevealPos = room.revealOrder.indexOf(chain.chainIndex);
              break;
            }
          }
          if (!targetEntry || targetEntry.hidden) {
            throw new RoomError(404, 'ENTRY_NOT_FOUND', 'Entry not available.');
          }
          if (room.phase === 'REVEAL' && !this.isEntryDisclosed(room, targetRevealPos, targetEntry.step)) {
            throw new RoomError(403, 'NOT_REVEALED', 'Entry has not been revealed yet.');
          }
          if (targetEntry.authorSeatId === seat.seatId) {
            throw new RoomError(400, 'SELF_REACTION', 'React to your friends’ cards!');
          }
          const list = targetEntry.reactions[reaction];
          const idx = list.indexOf(seat.seatId);
          if (idx >= 0) {
            list.splice(idx, 1);
          } else {
            list.push(seat.seatId);
            room.recentReactionBurst = {
              id: crypto.randomBytes(4).toString('hex'),
              entryId: targetEntry.entryId,
              reaction,
              at: Date.now(),
            };
          }
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'skipAwards': {
          requireHost();
          if (room.phase !== 'AWARDS' && room.phase !== 'REVEAL') {
            throw new RoomError(409, 'INVALID_PHASE', 'Not in awards phase.');
          }
          room.awardsSkipped = true;
          room.phase = 'GALLERY';
          room.revealAutoPlay = false;
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'finishAwards': {
          requireHost();
          if (room.phase !== 'AWARDS') {
            throw new RoomError(409, 'INVALID_PHASE', 'Not in awards phase.');
          }
          room.phase = 'GALLERY';
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'voteAward': {
          const seat = requirePlayer();
          if (seat.waitingForNextGame) throw new RoomError(403, 'WAITING_NEXT_ROUND', 'Not in this round.');
          if (room.phase !== 'AWARDS') {
            throw new RoomError(409, 'INVALID_PHASE', 'Award voting is closed.');
          }
          const category = String(action.category ?? '') as AwardCategory;
          const candidateId = String(action.candidateId ?? '');
          if (!['biggest_detour', 'great_doodle', 'best_guess'].includes(category)) {
            throw new RoomError(400, 'INVALID_CATEGORY', 'Unknown award category.');
          }
          if (category === 'biggest_detour') {
            const chain = room.chains.find((c) => c.chainId === candidateId && !c.hidden);
            if (!chain) throw new RoomError(400, 'INVALID_CANDIDATE', 'Chain not eligible.');
          } else {
            let entry: InternalEntry | null = null;
            for (const c of room.chains) {
              if (c.hidden) continue;
              const found = c.entries.find((e) => e.entryId === candidateId && !e.hidden);
              if (found) {
                entry = found;
                break;
              }
            }
            if (!entry) throw new RoomError(400, 'INVALID_CANDIDATE', 'Entry not eligible.');
            if (entry.authorSeatId === seat.seatId) {
              throw new RoomError(400, 'SELF_VOTE', 'You cannot vote for your own entry.');
            }
          }
          room.awardVotes[category][seat.seatId] = candidateId;
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'playAgain': {
          requireHost();
          if (!['GALLERY', 'AWARDS', 'REVEAL', 'CHOOSE', 'DRAW', 'GUESS', 'INTERSTITIAL'].includes(room.phase)) {
            throw new RoomError(409, 'INVALID_PHASE', 'Already in lobby.');
          }
          room.reclaimRequests = [];
          room.usedPromptIdsPrevRound = [
            ...room.usedPromptIdsCurrentRound,
            ...room.usedPromptIdsPrevRound,
          ].slice(-96);
          room.usedPromptIdsCurrentRound = [];
          room.roundId = `rd_${crypto.randomBytes(6).toString('base64url')}`;
          room.phase = 'LOBBY';
          room.previousPhase = null;
          room.paused = false;
          room.roster = [];
          room.step = 0;
          room.totalSteps = 0;
          room.deadlineAt = null;
          room.pausedRemainingMs = null;
          room.extendedThisStep = false;
          room.interstitialNextPhase = null;
          room.starters = {};
          room.chains = [];
          room.stepSubmissions = {};
          room.revealOrder = [];
          room.viewChainIndex = 0;
          room.viewStepIndex = 0;
          room.maxDisclosedChainIndex = -1;
          room.maxDisclosedStepIndex = -1;
          room.revealAutoPlay = false;
          room.awardsSkipped = false;
          room.awardVotes = { biggest_detour: {}, great_doodle: {}, best_guess: {} };
          for (const s of room.seats) {
            if (!s.left && !s.kicked) {
              s.waitingForNextGame = false;
              s.ready = Boolean(s.isBot);
            }
          }
          this.syncBotSeatsUnsafe(room);
          this.draftCache.delete(room.roomId);
          this.draftAssetCache.delete(room.roomId);
          await this.store.deleteDraftsForRoom(room.roomId);
          room.revision++;
          await this.saveRoomUnsafe(room, prevRev);
          break;
        }

        case 'endRoom': {
          requireHost();
          room.phase = 'CLOSED';
          room.revision++;
          const snap = await this.getSnapshotForAuth(room, auth);
          await this.deleteRoomInternal(room);
          return { ok: true, snapshot: { ...snap, public: { ...snap.public, phase: 'CLOSED' } } };
        }

        default:
          throw new RoomError(400, 'UNKNOWN_ACTION', `Unsupported action: ${kind}`);
      }

      const freshSnap = await this.getSnapshotForAuth(room, auth);
      return { ok: true, snapshot: freshSnap, extra };
    });
  }

  private electCaptainIfNeeded(room: InternalRoom, departedSeatId: string): void {
    if (room.captainSeatId !== departedSeatId) return;
    const next =
      room.seats.find((s) => !s.isBot && !s.left && !s.kicked && s.connected && !s.waitingForNextGame) ??
      room.seats.find((s) => !s.isBot && !s.left && !s.kicked && !s.waitingForNextGame) ??
      room.seats.find((s) => !s.isBot && !s.left && !s.kicked);
    room.captainSeatId = next?.seatId ?? null;
  }

  private async startRoundUnsafe(room: InternalRoom): Promise<void> {
    this.syncBotSeatsUnsafe(room);
    const eligibleHumans = room.seats.filter((s) => !s.isBot && !s.left && !s.kicked);
    if (eligibleHumans.length < 2) {
      throw new RoomError(409, 'NOT_ENOUGH_PLAYERS', 'At least 2 human players are needed to start a round.');
    }
    const eligibleSeats = room.seats.filter((s) => !s.left && !s.kicked);
    const hasBots = eligibleSeats.some((s) => Boolean(s.isBot));
    const resolved = hasBots
      ? { ok: true as const, mode: 'full_loop' as GameMode }
      : resolveModeForPlayerCount(room.settings.mode, eligibleSeats.length);
    if (!resolved.ok) {
      throw new RoomError(409, 'NOT_ENOUGH_PLAYERS', resolved.reason);
    }
    const mode: GameMode = resolved.mode;
    for (const s of eligibleSeats) {
      s.waitingForNextGame = false;
      s.ready = false;
    }

    const roster = shuffle(
      eligibleSeats.map((s) => s.seatId),
      this.rng
    );
    const { bySeat, reservedIds } = hasBots
      ? this.dealBalancedQuickDrawChoices(roster, room.usedPromptIdsPrevRound, 3)
      : assignUniqueStarterChoices(
          roster,
          loadPromptPack(
            room.settings.promptPack,
            room.settings.difficulty,
            room.settings.customPrompts
          ),
          room.usedPromptIdsPrevRound,
          this.rng,
          3
        );

    room.roundNumber++;
    room.roundId = `rd_${crypto.randomBytes(6).toString('base64url')}`;
    room.modeLocked = mode;
    room.roster = roster;
    room.totalSteps = computeTotalSteps(mode, roster.length);
    room.step = 0;
    room.phase = 'CHOOSE';
    room.paused = false;
    room.previousPhase = null;
    room.interstitialNextPhase = null;
    room.extendedThisStep = false;
    room.usedPromptIdsCurrentRound = [...reservedIds];
    room.starters = {};
    for (const seatId of roster) {
      room.starters[seatId] = {
        choices: bySeat[seatId] ?? [],
        rerollUsed: false,
      };
    }
    room.chains = roster.map((originSeatId, chainIndex) => ({
      chainId: `c_${room.roundId}_${chainIndex}`,
      chainIndex,
      originSeatId,
      hidden: false,
      entries: [],
    }));
    room.stepSubmissions = {};
    room.revealOrder = [];
    room.viewChainIndex = 0;
    room.viewStepIndex = 0;
    room.maxDisclosedChainIndex = -1;
    room.maxDisclosedStepIndex = -1;
    room.revealAutoPlay = false;
    room.awardsSkipped = false;
    room.awardVotes = { biggest_detour: {}, great_doodle: {}, best_guess: {} };

    const tempoCfg = TEMPOS[room.settings.tempo];
    room.deadlineAt = tempoCfg.chooseMs !== null ? Date.now() + tempoCfg.chooseMs : null;
    room.pausedRemainingMs = null;

    this.draftCache.delete(room.roomId);
    this.draftAssetCache.delete(room.roomId);
    await this.store.deleteDraftsForRoom(room.roomId);
    room.revision++;
    await this.saveRoomUnsafe(room);
    if (hasBots) {
      this.scheduleBotSubmissions(room.roomId, room.roundId, 0);
    }
  }

  private async recordEntryUnsafe(
    room: InternalRoom,
    seatId: string,
    payload: {
      status: 'submitted' | 'skipped';
      skipReason?: 'timeout_empty' | 'disconnected' | 'explicit_blank';
      isRecovery: boolean;
      recoveryDoodleId?: string;
      text?: string;
      assetId?: string;
      assetMime?: string;
    }
  ): Promise<InternalEntry> {
    const seatIndex = room.roster.indexOf(seatId);
    if (seatIndex < 0) {
      throw new RoomError(403, 'NOT_IN_ROUND', 'Seat is not in the active roster.');
    }
    const chainIndex = chainIndexForSeat(seatIndex, room.step, room.roster.length);
    const chain = room.chains[chainIndex];
    const existing = chain.entries.find((e) => e.step === room.step);
    if (existing) return existing;

    const entry: InternalEntry = {
      entryId: `e_${room.roundId}_${chainIndex}_${room.step}`,
      roundId: room.roundId,
      chainId: chain.chainId,
      chainIndex,
      step: room.step,
      type: stepTypeForStep(room.step),
      authorSeatId: seatId,
      status: payload.status,
      skipReason: payload.skipReason,
      isRecovery: payload.isRecovery,
      recoveryDoodleId: payload.recoveryDoodleId,
      text: payload.text,
      assetId: payload.assetId,
      assetMime: payload.assetMime,
      submittedAt: Date.now(),
      version: 1,
      hidden: false,
      reactions: {
        laugh: [],
        nailed_it: [],
        unexpected: [],
        brilliant_art: [],
      },
    };

    chain.entries.push(entry);
    room.stepSubmissions[seatId] = {
      entryId: entry.entryId,
      status: entry.status,
      submittedAt: entry.submittedAt,
      assetId: entry.assetId,
    };
    return entry;
  }

  private async maybeSealIfAllSubmittedUnsafe(room: InternalRoom): Promise<void> {
    const submittedCount = Object.keys(room.stepSubmissions).length;
    if (submittedCount >= room.roster.length) {
      await this.sealCurrentStepUnsafe(room, 'all_ready');
    } else {
      room.revision++;
      await this.saveRoomUnsafe(room);
    }
  }

  private async sealCurrentStepUnsafe(
    room: InternalRoom,
    _reason: 'all_ready' | 'timeout' | 'host_finish'
  ): Promise<void> {
    const type = stepTypeForStep(room.step);

    // Fill any unsubmitted seat atomically using last valid draft OR bot bank OR explicit skip
    for (let seatIndex = 0; seatIndex < room.roster.length; seatIndex++) {
      const seatId = room.roster[seatIndex];
      if (room.stepSubmissions[seatId]) continue;
      const seat = room.seats.find((s) => s.seatId === seatId);
      const isDisconnected = !seat || !seat.connected || seat.left || seat.kicked;

      if (seat?.isBot) {
        const chainIndex = chainIndexForSeat(seatIndex, room.step, room.roster.length);
        const chain = room.chains[chainIndex];
        const prevEntry = chain?.entries.find((e) => e.step === room.step - 1);
        if (type === 'prompt') {
          const st = room.starters[seatId];
          const choiceText =
            st?.choices[0]?.text ??
            formatQuickDrawLabel(
              FUN_QUICKDRAW_CATEGORIES[Math.floor(this.rng() * FUN_QUICKDRAW_CATEGORIES.length)]
            );
          await this.recordEntryUnsafe(room, seatId, {
            status: 'submitted',
            isRecovery: false,
            text: choiceText,
          });
        } else if (type === 'draw') {
          const promptText = prevEntry?.status !== 'skipped' && prevEntry?.text ? prevEntry.text : '';
          const { png } = generateBotDrawingSyncFromBank(promptText, this.rng);
          const assetId = `a_${room.roundId}_${room.step}_${seatId}_${crypto.randomBytes(3).toString('hex')}`;
          await this.store.saveAsset(
            room.roomId,
            assetId,
            {
              assetId,
              roomId: room.roomId,
              roundId: room.roundId,
              step: room.step,
              seatId,
              mime: 'image/png',
              sizeBytes: png.length,
              createdAt: Date.now(),
              isDraft: false,
            },
            png
          );
          await this.recordEntryUnsafe(room, seatId, {
            status: 'submitted',
            isRecovery: false,
            assetId,
            assetMime: 'image/png',
          });
        } else {
          // Guess fallback if host ended step before background ONNX completed
          let guessText = formatQuickDrawLabel(
            FUN_QUICKDRAW_CATEGORIES[Math.floor(this.rng() * FUN_QUICKDRAW_CATEGORIES.length)]
          );
          if (prevEntry?.assetId) {
            const bytes = prevEntry.assetId.startsWith('recovery:')
              ? renderRecoveryPngBuffer(prevEntry.assetId.slice('recovery:'.length))
              : (
                  this.draftAssetCache.get(room.roomId)?.get(prevEntry.assetId) ??
                  (await this.store.getAsset(room.roomId, prevEntry.assetId))
                )?.bytes;
            if (bytes) {
              const g = await generateBotGuessForImage(bytes, this.rng).catch(() => null);
              if (g?.text) guessText = g.text;
            }
          }
          await this.recordEntryUnsafe(room, seatId, {
            status: 'submitted',
            isRecovery: false,
            text: guessText,
          });
        }
        continue;
      }

      if (type === 'prompt') {
        const st = room.starters[seatId];
        const autoChoice = st?.choices[0]?.text ?? RECOVERY_PROMPTS[0];
        await this.recordEntryUnsafe(room, seatId, {
          status: 'submitted',
          isRecovery: true,
          text: autoChoice,
        });
      } else if (type === 'guess') {
        const draft = await this.getOwnDraftUnsafe(room, seatId);
        const text = sanitizePlainText(draft?.text ?? '', MAX_GUESS_LENGTH);
        if (text.length > 0) {
          await this.recordEntryUnsafe(room, seatId, {
            status: 'submitted',
            isRecovery: false,
            text,
          });
        } else {
          await this.recordEntryUnsafe(room, seatId, {
            status: 'skipped',
            skipReason: isDisconnected ? 'disconnected' : 'timeout_empty',
            isRecovery: false,
            text: isDisconnected ? 'Skipped (player disconnected)' : 'Skipped (no entry)',
          });
        }
      } else {
        // Draw step: commit last valid non-blank draft asset or mark skipped
        const draft = await this.getOwnDraftUnsafe(room, seatId);
        let committedAssetId: string | undefined;
        let committedMime: 'image/png' | 'image/webp' = 'image/png';
        if (draft?.assetId && draft.hasInk) {
          const stored =
            this.draftAssetCache.get(room.roomId)?.get(draft.assetId) ??
            (await this.store.getAsset(room.roomId, draft.assetId));
          if (stored) {
            const check = validateSubmittedImage(stored.bytes, stored.meta.mime);
            if (check.ok && !check.isBlank) {
              const assetId = `a_${room.roundId}_${room.step}_${seatId}_${crypto.randomBytes(3).toString('hex')}`;
              await this.store.saveAsset(
                room.roomId,
                assetId,
                {
                  assetId,
                  roomId: room.roomId,
                  roundId: room.roundId,
                  step: room.step,
                  seatId,
                  mime: check.mime,
                  sizeBytes: stored.bytes.length,
                  createdAt: Date.now(),
                  isDraft: false,
                },
                stored.bytes
              );
              committedAssetId = assetId;
              committedMime = check.mime;
            }
          }
        }
        if (committedAssetId) {
          await this.recordEntryUnsafe(room, seatId, {
            status: 'submitted',
            isRecovery: false,
            assetId: committedAssetId,
            assetMime: committedMime,
          });
        } else {
          await this.recordEntryUnsafe(room, seatId, {
            status: 'skipped',
            skipReason: isDisconnected ? 'disconnected' : 'timeout_empty',
            isRecovery: false,
            text: isDisconnected ? 'Skipped (player disconnected)' : 'Skipped (no drawing)',
          });
        }
      }
    }

    // Free in-memory autosave draft assets once this step is sealed
    this.draftAssetCache.delete(room.roomId);

    // Advance step or enter reveal
    if (room.step + 1 >= room.totalSteps) {
      room.phase = 'REVEAL';
      room.deadlineAt = null;
      room.pausedRemainingMs = null;
      room.extendedThisStep = false;
      room.interstitialNextPhase = null;
      room.stepSubmissions = {};
      room.revealOrder = shuffle(
        room.chains.map((c) => c.chainIndex),
        this.rng
      );
      room.viewChainIndex = 0;
      room.viewStepIndex = 0;
      room.maxDisclosedChainIndex = 0;
      room.maxDisclosedStepIndex = 0;
      room.revision++;
      await this.saveRoomUnsafe(room);
      return;
    }

    const nextStep = room.step + 1;
    const nextType = stepTypeForStep(nextStep);
    room.step = nextStep;
    room.stepSubmissions = {};
    room.extendedThisStep = false;
    room.phase = 'INTERSTITIAL';
    room.interstitialNextPhase = nextType === 'draw' ? 'DRAW' : 'GUESS';
    room.deadlineAt = Date.now() + INTERSTITIAL_MS;
    room.pausedRemainingMs = null;
    room.revision++;
    await this.saveRoomUnsafe(room);
  }

  private async enterNextActiveStepUnsafe(room: InternalRoom): Promise<void> {
    const nextPhase = room.interstitialNextPhase ?? 'DRAW';
    room.phase = nextPhase;
    room.interstitialNextPhase = null;
    const tempoCfg = TEMPOS[room.settings.tempo];
    const duration = nextPhase === 'DRAW' ? tempoCfg.drawMs : tempoCfg.guessMs;
    room.deadlineAt = duration !== null ? Date.now() + duration : null;
    room.pausedRemainingMs = null;
    room.extendedThisStep = false;
    room.revision++;
    await this.saveRoomUnsafe(room);
    if (this.roomHasActiveBots(room)) {
      this.scheduleBotSubmissions(room.roomId, room.roundId, room.step);
    }
  }

  private advanceRevealUnsafe(room: InternalRoom): void {
    const chainIdx = room.revealOrder[room.viewChainIndex];
    const chain = chainIdx !== undefined ? room.chains[chainIdx] : undefined;
    if (!chain) {
      room.phase = 'AWARDS';
      room.revealAutoPlay = false;
      return;
    }
    if (room.viewStepIndex + 1 < chain.entries.length) {
      room.viewStepIndex++;
      // Skip over hidden entries automatically without exposing them
      while (
        room.viewStepIndex < chain.entries.length &&
        chain.entries[room.viewStepIndex]?.hidden
      ) {
        room.viewStepIndex++;
      }
      if (room.viewStepIndex >= chain.entries.length) {
        room.viewStepIndex = Math.max(0, chain.entries.length - 1);
        this.updateDisclosureBoundaryUnsafe(room);
        if (room.viewChainIndex + 1 < room.revealOrder.length) {
          room.viewChainIndex++;
          room.viewStepIndex = 0;
        } else {
          room.phase = 'AWARDS';
          room.revealAutoPlay = false;
        }
      }
      this.updateDisclosureBoundaryUnsafe(room);
    } else if (room.viewChainIndex + 1 < room.revealOrder.length) {
      room.viewChainIndex++;
      room.viewStepIndex = 0;
      this.updateDisclosureBoundaryUnsafe(room);
    } else {
      room.phase = 'AWARDS';
      room.revealAutoPlay = false;
    }
  }

  private updateDisclosureBoundaryUnsafe(room: InternalRoom): void {
    if (room.viewChainIndex > room.maxDisclosedChainIndex) {
      room.maxDisclosedChainIndex = room.viewChainIndex;
      room.maxDisclosedStepIndex = room.viewStepIndex;
    } else if (
      room.viewChainIndex === room.maxDisclosedChainIndex &&
      room.viewStepIndex > room.maxDisclosedStepIndex
    ) {
      room.maxDisclosedStepIndex = room.viewStepIndex;
    }
  }

  private isEntryDisclosed(room: InternalRoom, revealPos: number, step: number): boolean {
    if (room.phase === 'AWARDS' || room.phase === 'GALLERY') return true;
    if (room.phase !== 'REVEAL') return false;
    if (revealPos < 0) return false;
    if (revealPos < room.maxDisclosedChainIndex) return true;
    if (revealPos === room.maxDisclosedChainIndex && step <= room.maxDisclosedStepIndex) return true;
    return false;
  }

  private recoveryDoodleFor(chainIndex: number, step: number): string {
    return BUNDLED_DOODLES[(chainIndex * 7 + step * 3) % BUNDLED_DOODLES.length].id;
  }

  private recoveryPromptFor(chainIndex: number, step: number): string {
    return RECOVERY_PROMPTS[(chainIndex * 3 + step) % RECOVERY_PROMPTS.length];
  }

  async getAuthorizedAsset(roomId: string, token: string, assetId: string): Promise<StoredAsset> {
    const { room, auth } = await this.resolveAuth(roomId, token);

    // Handle synthetic recovery sketches served strictly with auth & assignment/disclosure checks
    if (assetId.startsWith('recovery:')) {
      const doodleId = assetId.slice('recovery:'.length);
      if (!BUNDLED_DOODLES.some((d) => d.id === doodleId)) {
        throw new RoomError(404, 'ASSET_NOT_FOUND', 'Recovery doodle not found.');
      }
      const png = renderRecoveryPngBuffer(doodleId);
      return {
        meta: {
          assetId,
          roomId,
          roundId: room.roundId,
          step: room.step,
          seatId: 'system',
          mime: 'image/png',
          sizeBytes: png.length,
          createdAt: Date.now(),
          isDraft: false,
        },
        bytes: png,
      };
    }

    // Authorize: must belong to this room
    const stored =
      this.draftAssetCache.get(room.roomId)?.get(assetId) ??
      (await this.store.getAsset(room.roomId, assetId));
    if (!stored || stored.meta.roomId !== room.roomId) {
      throw new RoomError(404, 'ASSET_NOT_FOUND', 'Asset not found.');
    }

    // Draft assets: ONLY the author seat itself can ever read its own draft
    if (stored.meta.isDraft) {
      if (auth.role !== 'player' || auth.seatId !== stored.meta.seatId) {
        throw new RoomError(403, 'FORBIDDEN', 'You cannot access another player’s draft.');
      }
      return stored;
    }

    // Submitted entry asset lookup
    let ownerEntry: InternalEntry | null = null;
    let ownerChain: InternalChain | null = null;
    for (const c of room.chains) {
      const e = c.entries.find((en) => en.assetId === assetId);
      if (e) {
        ownerEntry = e;
        ownerChain = c;
        break;
      }
    }
    if (!ownerEntry || !ownerChain) {
      throw new RoomError(404, 'ASSET_NOT_FOUND', 'Asset record not found.');
    }

    // Check hidden status (non-hosts cannot view hidden art)
    if ((ownerChain.hidden || ownerEntry.hidden) && auth.role !== 'tv_host') {
      throw new RoomError(403, 'HIDDEN_CONTENT', 'This artwork has been hidden by the host.');
    }

    // Phase-scoped disclosure rules
    if (room.phase === 'REVEAL' || room.phase === 'AWARDS' || room.phase === 'GALLERY') {
      if (auth.role === 'player') {
        const seat = room.seats.find((s) => s.seatId === auth.seatId);
        if (seat?.waitingForNextGame) {
          throw new RoomError(403, 'WAITING_NEXT_ROUND', 'Gallery opens after this round.');
        }
      }
      const revealPos = room.revealOrder.indexOf(ownerChain.chainIndex);
      if (!this.isEntryDisclosed(room, revealPos, ownerEntry.step)) {
        throw new RoomError(403, 'NOT_REVEALED', 'This artwork has not been revealed yet.');
      }
      return stored;
    }

    // Mid-round: TV/displays NEVER see private drawings!
    if (auth.role !== 'player') {
      throw new RoomError(403, 'FORBIDDEN', 'TV cannot access unrevealed drawings.');
    }
    const seat = room.seats.find((s) => s.seatId === auth.seatId);
    if (!seat || seat.waitingForNextGame) {
      throw new RoomError(403, 'FORBIDDEN', 'Not participating in active round.');
    }
    // Author can read own just-submitted drawing for read-only view
    if (ownerEntry.authorSeatId === seat.seatId && ownerEntry.step === room.step) {
      return stored;
    }
    // Assigned guesser can read ONLY the immediately preceding step (room.step - 1) on their assigned chain
    if (room.phase === 'GUESS' && ownerEntry.step === room.step - 1) {
      const seatIdx = room.roster.indexOf(seat.seatId);
      const assignedChainIdx = chainIndexForSeat(seatIdx, room.step, room.roster.length);
      if (assignedChainIdx === ownerChain.chainIndex) {
        return stored;
      }
    }

    throw new RoomError(403, 'FORBIDDEN', 'Not authorized to view this drawing.');
  }

  private buildPublicSeats(room: InternalRoom): PublicSeatView[] {
    return room.seats
      .filter((s) => !s.kicked)
      .map((s) => ({
        seatId: s.seatId,
        nickname: s.nickname,
        avatarId: s.avatarId,
        connected: s.connected,
        ready: s.ready,
        isCaptain: room.captainSeatId === s.seatId && !s.left,
        waitingForNextGame: s.waitingForNextGame,
        submittedCurrentStep: Boolean(room.stepSubmissions[s.seatId]),
        left: s.left,
        kicked: s.kicked,
        joinOrder: s.joinOrder,
        isBot: Boolean(s.isBot),
      }));
  }

  private buildDisclosedChain(
    room: InternalRoom,
    revealIndex: number,
    includeAll: boolean,
    viewerSeatId?: string,
    includeHidden = false
  ): DisclosedChainView | null {
    const chainIdx = room.revealOrder[revealIndex];
    const chain = chainIdx !== undefined ? room.chains[chainIdx] : undefined;
    if (!chain) return null;
    if (chain.hidden && !includeHidden) return null;

    const seatMap = new Map(room.seats.map((s) => [s.seatId, s]));
    const origin = seatMap.get(chain.originSeatId);

    const entries: DisclosedEntryView[] = [];
    for (const e of chain.entries) {
      if (!includeAll && !this.isEntryDisclosed(room, revealIndex, e.step)) continue;
      if (e.hidden && !includeHidden) continue;
      const author = seatMap.get(e.authorSeatId);
      const myReactions: ReactionType[] = [];
      if (viewerSeatId) {
        for (const r of ['laugh', 'nailed_it', 'unexpected', 'brilliant_art'] as ReactionType[]) {
          if (e.reactions[r].includes(viewerSeatId)) myReactions.push(r);
        }
      }
      entries.push({
        entryId: e.entryId,
        chainIndex: e.chainIndex,
        step: e.step,
        type: e.type,
        authorSeatId: e.authorSeatId,
        authorNickname: author?.nickname ?? 'Player',
        authorAvatarId: author?.avatarId ?? 'crayon',
        status: e.status,
        skipReason: e.skipReason,
        isRecovery: e.isRecovery,
        recoveryDoodleId: e.recoveryDoodleId,
        text: e.text,
        assetId: e.assetId,
        assetUrl: e.assetId ? `/api/rooms/${room.roomId}/assets/${e.assetId}` : undefined,
        hidden: e.hidden,
        reactions: {
          laugh: e.reactions.laugh.length,
          nailed_it: e.reactions.nailed_it.length,
          unexpected: e.reactions.unexpected.length,
          brilliant_art: e.reactions.brilliant_art.length,
        },
        myReactions: viewerSeatId ? myReactions : undefined,
        isOwnEntry: viewerSeatId ? e.authorSeatId === viewerSeatId : undefined,
      });
    }

    const complete =
      room.phase === 'AWARDS' ||
      room.phase === 'GALLERY' ||
      revealIndex < room.maxDisclosedChainIndex ||
      (revealIndex === room.maxDisclosedChainIndex &&
        room.maxDisclosedStepIndex >= chain.entries.length - 1);

    return {
      chainId: chain.chainId,
      revealIndex,
      originSeatId: chain.originSeatId,
      originNickname: origin?.nickname ?? 'Player',
      originAvatarId: origin?.avatarId ?? 'crayon',
      totalSteps: chain.entries.length,
      hidden: chain.hidden,
      entries,
      complete,
    };
  }

  private buildRevealState(
    room: InternalRoom,
    viewerSeatId?: string,
    includeHidden = false
  ): RevealStateView | null {
    if (room.phase !== 'REVEAL' && room.phase !== 'AWARDS' && room.phase !== 'GALLERY') return null;
    const seatMap = new Map(room.seats.map((s) => [s.seatId, s]));
    const revealedChains = room.revealOrder
      .map((chainIdx, revealIndex) => {
        if (revealIndex > room.maxDisclosedChainIndex && room.phase === 'REVEAL') return null;
        const chain = room.chains[chainIdx];
        if (!chain) return null;
        if (chain.hidden && !includeHidden) return null;
        const origin = seatMap.get(chain.originSeatId);
        const unlockedCount =
          room.phase !== 'REVEAL' || revealIndex < room.maxDisclosedChainIndex
            ? chain.entries.length
            : Math.min(chain.entries.length, room.maxDisclosedStepIndex + 1);
        return {
          revealIndex,
          chainId: chain.chainId,
          originNickname: origin?.nickname ?? 'Player',
          originAvatarId: origin?.avatarId ?? 'crayon',
          hidden: chain.hidden,
          complete: unlockedCount >= chain.entries.length,
          unlockedCount,
          totalSteps: chain.entries.length,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const currentChain = this.buildDisclosedChain(
      room,
      room.viewChainIndex,
      false,
      viewerSeatId,
      includeHidden
    );

    return {
      totalChains: room.revealOrder.length,
      viewChainIndex: room.viewChainIndex,
      viewStepIndex: room.viewStepIndex,
      maxDisclosedChainIndex: room.maxDisclosedChainIndex,
      maxDisclosedStepIndex: room.maxDisclosedStepIndex,
      autoPlay: room.revealAutoPlay,
      autoIntervalMs: room.revealAutoIntervalMs,
      currentChain,
      revealedChains,
      recentReactionBurst: room.recentReactionBurst,
    };
  }

  private buildAwardsState(room: InternalRoom, viewerSeatId?: string): AwardsStateView | null {
    if (room.phase !== 'AWARDS' && room.phase !== 'GALLERY') return null;
    const seatNames: Record<string, string> = {};
    for (const s of room.seats) seatNames[s.seatId] = s.nickname;

    const biggestDetourCandidates: AwardCandidate[] = [];
    const greatDoodleCandidates: AwardCandidate[] = [];
    const bestGuessCandidates: AwardCandidate[] = [];

    for (const chain of room.chains) {
      if (chain.hidden) continue;
      const first = chain.entries.find((e) => !e.hidden && e.type === 'prompt');
      const last = [...chain.entries].reverse().find((e) => !e.hidden);
      biggestDetourCandidates.push({
        id: chain.chainId,
        label: `${first?.text ?? 'Start'} → ${last?.text ?? 'Drawing'}`,
        chainId: chain.chainId,
        authorNickname: seatNames[chain.originSeatId] ?? 'Player',
        startText: first?.text,
        endText: last?.text,
        endAssetUrl: last?.assetId ? `/api/rooms/${room.roomId}/assets/${last.assetId}` : undefined,
      });

      for (const e of chain.entries) {
        if (e.hidden || e.status !== 'submitted') continue;
        if (e.type === 'draw' && e.assetId) {
          greatDoodleCandidates.push({
            id: e.entryId,
            label: `${seatNames[e.authorSeatId] ?? 'Player'}'s drawing`,
            authorSeatId: e.authorSeatId,
            authorNickname: seatNames[e.authorSeatId] ?? 'Player',
            chainId: chain.chainId,
            step: e.step,
            assetUrl: `/api/rooms/${room.roomId}/assets/${e.assetId}`,
          });
        } else if (e.type === 'guess' && e.text) {
          bestGuessCandidates.push({
            id: e.entryId,
            label: e.text,
            authorSeatId: e.authorSeatId,
            authorNickname: seatNames[e.authorSeatId] ?? 'Player',
            chainId: chain.chainId,
            step: e.step,
            text: e.text,
          });
        }
      }
    }

    const myVotes: Partial<Record<AwardCategory, string>> | undefined = viewerSeatId
      ? {
          biggest_detour: room.awardVotes.biggest_detour[viewerSeatId],
          great_doodle: room.awardVotes.great_doodle[viewerSeatId],
          best_guess: room.awardVotes.best_guess[viewerSeatId],
        }
      : undefined;

    const results =
      room.phase === 'GALLERY' && !room.awardsSkipped
        ? computeAwardWinners(room.awardVotes, room.chains, seatNames, room.roomId)
        : undefined;

    return {
      skipped: room.awardsSkipped,
      votedCounts: {
        biggest_detour: Object.keys(room.awardVotes.biggest_detour).length,
        great_doodle: Object.keys(room.awardVotes.great_doodle).length,
        best_guess: Object.keys(room.awardVotes.best_guess).length,
      },
      totalEligibleVoters: room.roster.filter((id) => !room.seats.find((s) => s.seatId === id)?.isBot).length,
      candidates: {
        biggest_detour: biggestDetourCandidates,
        great_doodle: greatDoodleCandidates,
        best_guess: bestGuessCandidates,
      },
      myVotes,
      results,
    };
  }

  private buildPublicRoomState(
    room: InternalRoom,
    viewerSeatId?: string,
    includeHidden = false,
    allowReveal = true
  ): PublicRoomState {
    const seats = this.buildPublicSeats(room);
    const activePlayerCount = room.seats.filter((s) => !s.left && !s.kicked).length;
    const readyCount = Object.keys(room.stepSubmissions).length;
    const reveal = allowReveal ? this.buildRevealState(room, viewerSeatId, includeHidden) : null;
    const awards = allowReveal ? this.buildAwardsState(room, viewerSeatId) : null;
    const galleryChains =
      allowReveal && room.phase === 'GALLERY'
        ? room.revealOrder
            .map((_, idx) => this.buildDisclosedChain(room, idx, true, viewerSeatId, includeHidden))
            .filter((c): c is DisclosedChainView => c !== null)
        : null;

    return {
      roomId: room.roomId,
      code: room.code,
      phase: room.phase,
      previousPhase: room.previousPhase,
      paused: room.paused,
      roundId: room.roundId,
      roundNumber: room.roundNumber,
      revision: room.revision,
      settings: structuredClone(room.settings),
      aiBotProvider: this.gemini.enabled ? 'gemini' : 'local',
      seats,
      activePlayerCount,
      step: room.step,
      totalSteps: room.totalSteps,
      stepType: ['CHOOSE', 'DRAW', 'GUESS'].includes(room.phase) ? stepTypeForStep(room.step) : null,
      interstitialNextPhase: room.interstitialNextPhase,
      readyCount,
      deadlineAt: room.deadlineAt,
      pausedRemainingMs: room.pausedRemainingMs,
      extendedThisStep: room.extendedThisStep,
      serverNow: Date.now(),
      reveal,
      awards,
      galleryChains,
      reclaimRequests: room.reclaimRequests ?? [],
      expiresAt: room.expiresAt,
    };
  }

  buildTvSnapshot(room: InternalRoom, role: 'tv_host' | 'display_only'): TvSnapshot {
    return {
      role,
      public: this.buildPublicRoomState(room, undefined, role === 'tv_host', true),
      canControl: role === 'tv_host',
    };
  }

  buildPlayerSnapshot(room: InternalRoom, seat: InternalSeat): PlayerSnapshot {
    const publicSeat: PublicSeatView = {
      seatId: seat.seatId,
      nickname: seat.nickname,
      avatarId: seat.avatarId,
      connected: seat.connected,
      ready: seat.ready,
      isCaptain: room.captainSeatId === seat.seatId && !seat.left,
      waitingForNextGame: seat.waitingForNextGame,
      submittedCurrentStep: Boolean(room.stepSubmissions[seat.seatId]),
      left: seat.left,
      kicked: seat.kicked,
      joinOrder: seat.joinOrder,
    };

    // Late joiners mid-round get ZERO secrets, assignments, reveal, or gallery until next round
    const allowReveal = !seat.waitingForNextGame;
    let assignment: PrivateAssignment | null = null;

    if (!seat.waitingForNextGame && ['CHOOSE', 'DRAW', 'GUESS'].includes(room.phase)) {
      const sub = room.stepSubmissions[seat.seatId];
      const draft = this.draftCache.get(room.roomId)?.get(seat.seatId);
      const matchDraft = draft && draft.roundId === room.roundId && draft.step === room.step ? draft : null;

      if (room.phase === 'CHOOSE') {
        const st = room.starters[seat.seatId];
        assignment = {
          roundId: room.roundId,
          step: 0,
          type: 'prompt',
          submitted: Boolean(sub),
          submittedAt: sub?.submittedAt,
          submittedStatus: sub?.status,
          draftRevision: matchDraft?.draftRevision ?? 0,
          draftSavedAt: matchDraft?.updatedAt,
          promptChoices: sub ? undefined : st?.choices,
          rerollUsed: st?.rerollUsed ?? false,
          allowCustomStarters: !this.roomHasActiveBots(room) && room.settings.allowCustomStarters,
        };
      } else {
        const seatIndex = room.roster.indexOf(seat.seatId);
        if (seatIndex >= 0) {
          const chainIndex = chainIndexForSeat(seatIndex, room.step, room.roster.length);
          const chain = room.chains[chainIndex];
          const prevEntry = chain?.entries.find((e) => e.step === room.step - 1);

          if (room.phase === 'DRAW') {
            let promptText = prevEntry?.text ?? '';
            let promptIsRecovery = false;
            if (!prevEntry || prevEntry.status === 'skipped' || !promptText) {
              promptText = this.recoveryPromptFor(chainIndex, room.step);
              promptIsRecovery = true;
            }
            assignment = {
              roundId: room.roundId,
              step: room.step,
              type: 'draw',
              submitted: Boolean(sub),
              submittedAt: sub?.submittedAt,
              submittedStatus: sub?.status,
              draftRevision: matchDraft?.draftRevision ?? 0,
              draftSavedAt: matchDraft?.updatedAt,
              promptText,
              promptIsRecovery,
              ownSubmittedAssetId: sub?.assetId,
              ownSubmittedAssetUrl: sub?.assetId
                ? `/api/rooms/${room.roomId}/assets/${sub.assetId}`
                : undefined,
            };
          } else {
            // GUESS phase: strictly show immediately prior image OR recovery sketch
            let receivedAssetId = prevEntry?.assetId;
            let receivedIsRecovery = false;
            let receivedRecoveryDoodleId: string | undefined;
            if (!prevEntry || prevEntry.status === 'skipped' || !receivedAssetId) {
              receivedRecoveryDoodleId = this.recoveryDoodleFor(chainIndex, room.step);
              receivedAssetId = `recovery:${receivedRecoveryDoodleId}`;
              receivedIsRecovery = true;
            }
            assignment = {
              roundId: room.roundId,
              step: room.step,
              type: 'guess',
              submitted: Boolean(sub),
              submittedAt: sub?.submittedAt,
              submittedStatus: sub?.status,
              draftRevision: matchDraft?.draftRevision ?? 0,
              draftSavedAt: matchDraft?.updatedAt,
              receivedAssetId,
              receivedAssetUrl: `/api/rooms/${room.roomId}/assets/${encodeURIComponent(receivedAssetId)}`,
              receivedIsRecovery,
              receivedRecoveryDoodleId,
            };
          }
        }
      }
    }

    const ownGalleryAssets =
      allowReveal && room.phase === 'GALLERY'
        ? room.chains.flatMap((c) => {
            if (c.hidden) return [];
            return c.entries
              .filter((e) => !e.hidden && e.type === 'draw' && e.authorSeatId === seat.seatId && e.assetId)
              .map((e) => {
                const prev = c.entries.find((p) => p.step === e.step - 1);
                return {
                  assetId: e.assetId!,
                  assetUrl: `/api/rooms/${room.roomId}/assets/${e.assetId}`,
                  chainId: c.chainId,
                  step: e.step,
                  promptText: prev?.text,
                };
              });
          })
        : undefined;

    return {
      role: 'player',
      public: this.buildPublicRoomState(room, seat.seatId, false, allowReveal),
      mySeat: publicSeat,
      canControl: room.captainSeatId === seat.seatId && !seat.left,
      assignment,
      waitingForNextGame: seat.waitingForNextGame,
      ownGalleryAssets,
    };
  }
}
