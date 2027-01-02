export type GameMode = 'full_loop' | 'extended_loop' | 'two_player';
export type TempoId = 'quick' | 'standard' | 'relaxed' | 'untimed';
export type PromptPackId =
  | 'classic'
  | 'quickdraw'
  | 'mixed'
  | 'animals'
  | 'everyday'
  | 'food'
  | 'travel'
  | 'winter'
  | 'custom';
export type Difficulty = 'family' | 'absurd';
export type StepType = 'prompt' | 'draw' | 'guess';
export type EntryStatus = 'submitted' | 'skipped';
export type SkipReason = 'timeout_empty' | 'disconnected' | 'explicit_blank';
export type ReactionType = 'laugh' | 'nailed_it' | 'unexpected' | 'brilliant_art';
export type AwardCategory = 'biggest_detour' | 'great_doodle' | 'best_guess';

export type RoomPhase =
  | 'LOBBY'
  | 'CHOOSE'
  | 'INTERSTITIAL'
  | 'DRAW'
  | 'GUESS'
  | 'REVEAL'
  | 'AWARDS'
  | 'GALLERY'
  | 'CLOSED';

export type AvatarId =
  | 'nib'
  | 'crayon'
  | 'brushy'
  | 'marker'
  | 'chalky'
  | 'inky'
  | 'rubby'
  | 'ruler';

export interface TempoConfig {
  id: TempoId;
  label: string;
  chooseMs: number | null;
  drawMs: number | null;
  guessMs: number | null;
}

export interface ColorSwatch {
  hex: string;
  name: string;
}

export interface RoomSettings {
  mode: GameMode;
  tempo: TempoId;
  promptPack: PromptPackId;
  difficulty: Difficulty;
  allowCustomStarters: boolean;
  customPrompts: string[];
  fillWithBots: boolean;
}

export interface PromptChoice {
  id: string;
  text: string;
  category: Exclude<PromptPackId, 'mixed'>;
  difficulty: Difficulty;
}

export interface PublicSeatView {
  seatId: string;
  nickname: string;
  avatarId: AvatarId;
  connected: boolean;
  ready: boolean;
  isCaptain: boolean;
  waitingForNextGame: boolean;
  submittedCurrentStep: boolean;
  left: boolean;
  kicked: boolean;
  joinOrder: number;
  isBot?: boolean;
}

export interface DisclosedEntryView {
  entryId: string;
  chainIndex: number;
  step: number;
  type: StepType;
  authorSeatId: string;
  authorNickname: string;
  authorAvatarId: AvatarId;
  status: EntryStatus;
  skipReason?: SkipReason;
  isRecovery: boolean;
  recoveryDoodleId?: string;
  text?: string;
  assetUrl?: string;
  assetId?: string;
  hidden: boolean;
  reactions: Record<ReactionType, number>;
  myReactions?: ReactionType[];
  isOwnEntry?: boolean;
}

export interface DisclosedChainView {
  chainId: string;
  revealIndex: number;
  originSeatId: string;
  originNickname: string;
  originAvatarId: AvatarId;
  totalSteps: number;
  hidden: boolean;
  entries: DisclosedEntryView[];
  complete: boolean;
}

export interface RevealStateView {
  totalChains: number;
  viewChainIndex: number;
  viewStepIndex: number;
  maxDisclosedChainIndex: number;
  maxDisclosedStepIndex: number;
  autoPlay: boolean;
  autoIntervalMs: number;
  currentChain: DisclosedChainView | null;
  revealedChains: Array<{
    revealIndex: number;
    chainId: string;
    originNickname: string;
    originAvatarId: AvatarId;
    hidden: boolean;
    complete: boolean;
    unlockedCount: number;
    totalSteps: number;
  }>;
  recentReactionBurst?: {
    id: string;
    entryId: string;
    reaction: ReactionType;
    at: number;
  };
}

export interface AwardCandidate {
  id: string;
  label: string;
  authorSeatId?: string;
  authorNickname?: string;
  chainId: string;
  step?: number;
  assetUrl?: string;
  text?: string;
  startText?: string;
  endText?: string;
  endAssetUrl?: string;
}

export interface AwardWinner {
  candidateId: string;
  label: string;
  votes: number;
  authorNickname?: string;
  chainId: string;
  step?: number;
  assetUrl?: string;
  text?: string;
}

export interface AwardsStateView {
  skipped: boolean;
  votedCounts: Record<AwardCategory, number>;
  totalEligibleVoters: number;
  candidates: Record<AwardCategory, AwardCandidate[]>;
  myVotes?: Partial<Record<AwardCategory, string>>;
  results?: Record<AwardCategory, AwardWinner[]>;
}

export interface ReclaimRequestView {
  requestId: string;
  seatId: string;
  nickname: string;
  avatarId: AvatarId;
  requestedAt: number;
}

export interface PublicRoomState {
  roomId: string;
  code: string;
  phase: RoomPhase;
  previousPhase: RoomPhase | null;
  paused: boolean;
  roundId: string;
  roundNumber: number;
  revision: number;
  settings: RoomSettings;
  aiBotProvider?: 'gemini' | 'local';
  seats: PublicSeatView[];
  activePlayerCount: number;
  step: number;
  totalSteps: number;
  stepType: StepType | null;
  interstitialNextPhase: 'DRAW' | 'GUESS' | null;
  readyCount: number;
  deadlineAt: number | null;
  pausedRemainingMs: number | null;
  extendedThisStep: boolean;
  serverNow: number;
  reveal: RevealStateView | null;
  awards: AwardsStateView | null;
  galleryChains: DisclosedChainView[] | null;
  reclaimRequests: ReclaimRequestView[];
  lastErrorBanner?: string;
  expiresAt: number;
}

export interface PrivateAssignment {
  roundId: string;
  step: number;
  type: StepType;
  submitted: boolean;
  submittedAt?: number;
  submittedStatus?: EntryStatus;
  draftRevision: number;
  draftSavedAt?: number;
  // Step 0 prompt choice
  promptChoices?: PromptChoice[];
  rerollUsed?: boolean;
  allowCustomStarters?: boolean;
  // Odd step: draw from immediately prior text ONLY
  promptText?: string;
  promptIsRecovery?: boolean;
  // Even step: guess from immediately prior image ONLY
  receivedAssetUrl?: string;
  receivedAssetId?: string;
  receivedIsRecovery?: boolean;
  receivedRecoveryDoodleId?: string;
  // Local read-only reference after own submit
  ownSubmittedAssetId?: string;
  ownSubmittedAssetUrl?: string;
}

export interface TvSnapshot {
  role: 'tv_host' | 'display_only';
  public: PublicRoomState;
  canControl: boolean;
  displayOnlyUrl?: string;
}

export interface PlayerSnapshot {
  role: 'player';
  public: PublicRoomState;
  mySeat: PublicSeatView;
  canControl: boolean;
  assignment: PrivateAssignment | null;
  waitingForNextGame: boolean;
  ownGalleryAssets?: Array<{
    assetId: string;
    assetUrl: string;
    chainId: string;
    step: number;
    promptText?: string;
  }>;
}

export type RoleSnapshot = TvSnapshot | PlayerSnapshot;

// Compact bounded drawing operations for edit recovery & undo/redo
export type DrawTool =
  | 'pencil'
  | 'marker'
  | 'highlighter'
  | 'eraser'
  | 'line'
  | 'rect'
  | 'ellipse'
  | 'fill'
  | 'eyedropper';

export interface StrokePoint {
  x: number;
  y: number;
  p: number; // pressure 0.1..1
}

export interface StrokeOp {
  kind: 'stroke';
  id: string;
  tool: 'pencil' | 'marker' | 'highlighter' | 'eraser';
  color: string;
  width: number;
  opacity: number; // 0.1..1
  points: StrokePoint[];
}

export interface ShapeOp {
  kind: 'shape';
  id: string;
  tool: 'line' | 'rect' | 'ellipse';
  color: string;
  width: number;
  opacity: number;
  filled: boolean;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface FillOp {
  kind: 'fill';
  id: string;
  color: string;
  x: number;
  y: number;
  tolerance: number;
}

export interface ClearOp {
  kind: 'clear';
  id: string;
}

export type DrawingOp = StrokeOp | ShapeOp | FillOp | ClearOp;

export interface DraftRecord {
  roomId: string;
  seatId: string;
  roundId: string;
  step: number;
  type: StepType;
  draftRevision: number;
  updatedAt: number;
  text?: string;
  ops?: DrawingOp[];
  assetId?: string;
  hasInk?: boolean;
}

// Server-internal authoritative structures (NEVER serialized to clients directly)
export interface InternalSeat {
  seatId: string;
  seatTokenHash: string;
  nickname: string;
  baseNickname: string;
  avatarId: AvatarId;
  connected: boolean;
  ready: boolean;
  waitingForNextGame: boolean;
  left: boolean;
  kicked: boolean;
  joinOrder: number;
  lastSeenAt: number;
  isBot?: boolean;
}

export interface InternalEntry {
  entryId: string;
  roundId: string;
  chainId: string;
  chainIndex: number;
  step: number;
  type: StepType;
  authorSeatId: string;
  status: EntryStatus;
  skipReason?: SkipReason;
  isRecovery: boolean;
  recoveryDoodleId?: string;
  text?: string;
  assetId?: string;
  assetMime?: string;
  submittedAt: number;
  version: number;
  hidden: boolean;
  reactions: Record<ReactionType, string[]>; // seatIds
}

export interface InternalChain {
  chainId: string;
  chainIndex: number;
  originSeatId: string;
  hidden: boolean;
  entries: InternalEntry[];
}

export interface InternalStarterState {
  choices: PromptChoice[];
  rerollUsed: boolean;
  selectedPromptId?: string;
  customText?: string;
}

export interface InternalRoom {
  roomId: string;
  code: string;
  hostControlTokenHash: string;
  displayOnlyTokenHash: string;
  captainSeatId: string | null;
  phase: RoomPhase;
  previousPhase: RoomPhase | null;
  paused: boolean;
  roundId: string;
  roundNumber: number;
  revision: number;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  settings: RoomSettings;
  seats: InternalSeat[];
  // Active round state
  roster: string[]; // frozen shuffled seatIds
  modeLocked: GameMode;
  totalSteps: number;
  step: number;
  interstitialNextPhase: 'DRAW' | 'GUESS' | null;
  deadlineAt: number | null;
  pausedRemainingMs: number | null;
  extendedThisStep: boolean;
  usedPromptIdsPrevRound: string[];
  usedPromptIdsCurrentRound: string[];
  starters: Record<string, InternalStarterState>;
  chains: InternalChain[];
  stepSubmissions: Record<string, { entryId: string; status: EntryStatus; submittedAt: number; assetId?: string }>;
  // Reveal state
  revealOrder: number[]; // shuffled chainIndex array
  viewChainIndex: number;
  viewStepIndex: number;
  maxDisclosedChainIndex: number;
  maxDisclosedStepIndex: number;
  revealAutoPlay: boolean;
  revealAutoIntervalMs: number;
  recentReactionBurst?: {
    id: string;
    entryId: string;
    reaction: ReactionType;
    at: number;
  };
  // Awards state
  awardsSkipped: boolean;
  awardVotes: Record<AwardCategory, Record<string, string>>; // seatId -> candidateId
  reclaimRequests?: ReclaimRequestView[];
}
