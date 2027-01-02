import type { TempoId, TempoConfig, ColorSwatch } from './types.js';

export const APP_VERSION = '1.0.0';

export const ARTBOARD_WIDTH = 1024;
export const ARTBOARD_HEIGHT = 768;

export const MAX_IMAGE_BYTES = 1_048_576; // 1 MB hard cap
export const TARGET_IMAGE_BYTES = 307_200; // 300 KB target
export const MAX_DRAFT_OPS = 400;
export const MAX_POINTS_PER_STROKE = 2_000;
export const MAX_TOTAL_POINTS = 40_000;
export const MAX_DRAFT_JSON_BYTES = 524_288; // 512 KB
export const MAX_UNDO_STEPS = 60;

export const MAX_PLAYERS = 8;
export const MIN_PLAYERS_FULL = 3;
export const MIN_PLAYERS_EXTENDED = 3;
export const MAX_PLAYERS_EXTENDED = 4;
export const MIN_PLAYERS_TWO_PLAYER = 2;

export const MAX_NICKNAME_LENGTH = 20;
export const MAX_GUESS_LENGTH = 100;
export const MAX_CUSTOM_PROMPT_LENGTH = 100;
export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

// Bounded delivery window after drawing locks on the phone.
export const DRAW_UPLOAD_GRACE_MS = 3_000;
export const INTERSTITIAL_MS = 2_000;
export const STEP_EXTENSION_MS = 30_000;
export const ROOM_IDLE_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
export const GALLERY_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const MAX_ROOM_ASSETS_STANDARD = 32;
export const MAX_ROOM_ASSETS_EXTENDED = 40;
export const FIRESTORE_CHUNK_BYTES = 700_000;

export const TEMPOS: Record<TempoId, TempoConfig> = {
  quick: {
    id: 'quick',
    label: 'Quick',
    chooseMs: 30_000,
    drawMs: 45_000,
    guessMs: 25_000,
  },
  standard: {
    id: 'standard',
    label: 'Standard',
    chooseMs: 45_000,
    drawMs: 75_000,
    guessMs: 40_000,
  },
  relaxed: {
    id: 'relaxed',
    label: 'Relaxed',
    chooseMs: 60_000,
    drawMs: 120_000,
    guessMs: 60_000,
  },
  untimed: {
    id: 'untimed',
    label: 'No Timer',
    chooseMs: null,
    drawMs: null,
    guessMs: null,
  },
};

export const WIDTH_PRESETS = [2, 5, 12, 25, 50] as const;

export const COLOR_SWATCHES: ColorSwatch[] = [
  // Neutrals & inks
  { hex: '#17283A', name: 'Sketchbook Ink' },
  { hex: '#000000', name: 'Black' },
  { hex: '#4B5563', name: 'Charcoal Gray' },
  { hex: '#8B95A1', name: 'Graphite' },
  { hex: '#CBD5E1', name: 'Cloud Gray' },
  { hex: '#FFFFFF', name: 'White' },
  // Skin & earth tones
  { hex: '#FCE4D6', name: 'Light Peach' },
  { hex: '#F1C27D', name: 'Warm Sand' },
  { hex: '#C68642', name: 'Honey Tan' },
  { hex: '#8D5524', name: 'Cinnamon Brown' },
  { hex: '#5C3A21', name: 'Espresso' },
  { hex: '#A0522D', name: 'Sienna' },
  // Warm brights
  { hex: '#D64C40', name: 'Tomato Red' },
  { hex: '#EF4444', name: 'Cherry Red' },
  { hex: '#F97316', name: 'Tangerine' },
  { hex: '#FB923C', name: 'Apricot' },
  { hex: '#F4C75B', name: 'Pencil Yellow' },
  { hex: '#FDE047', name: 'Lemon' },
  // Greens
  { hex: '#A3E635', name: 'Lime' },
  { hex: '#2E7D46', name: 'Grass Green' },
  { hex: '#10B981', name: 'Mint' },
  { hex: '#0F766E', name: 'Pine Teal' },
  // Blues & purples
  { hex: '#38BDF8', name: 'Sky Blue' },
  { hex: '#3668B8', name: 'Cornflower' },
  { hex: '#1D4ED8', name: 'Cobalt' },
  { hex: '#7C3AED', name: 'Grape' },
  { hex: '#C084FC', name: 'Lavender' },
  { hex: '#EC4899', name: 'Bubblegum Pink' },
];

export const REACTION_META = [
  { id: 'laugh' as const, label: 'Haha!', symbol: 'LOL', desc: 'Made me laugh' },
  { id: 'nailed_it' as const, label: 'Nailed it', symbol: '★', desc: 'Spot on' },
  { id: 'unexpected' as const, label: 'Twist!', symbol: '!', desc: 'Unexpected turn' },
  { id: 'brilliant_art' as const, label: 'Great art', symbol: '✦', desc: 'Brilliant drawing' },
];

export const AWARD_META = [
  { id: 'biggest_detour' as const, label: 'Biggest Detour', desc: 'The story that drifted farthest from start to finish' },
  { id: 'great_doodle' as const, label: 'Great Doodle', desc: 'A drawing that stole the show' },
  { id: 'best_guess' as const, label: 'Best Guess', desc: 'A guess that nailed it or made it funnier' },
];

export const PACK_OPTIONS = [
  { id: 'classic' as const, label: 'Classic Simple (Telestrations-style)' },
  { id: 'quickdraw' as const, label: 'Quick, Draw! & Combos' },
  { id: 'mixed' as const, label: 'Silly Scenes (Mixed)' },
  { id: 'animals' as const, label: 'Animals' },
  { id: 'everyday' as const, label: 'Everyday Weirdness' },
  { id: 'food' as const, label: 'Food' },
  { id: 'travel' as const, label: 'Travel' },
  { id: 'winter' as const, label: 'Winter & Holidays' },
  { id: 'custom' as const, label: 'Custom Only' },
];

export const BOT_PERSONAS = [
  { id: 'doodlebot', nickname: 'DoodleBot', avatarId: 'nib' as const },
  { id: 'sketchy', nickname: 'Sketchy', avatarId: 'marker' as const },
  { id: 'inkblot', nickname: 'Inkblot', avatarId: 'inky' as const },
  { id: 'scribbles', nickname: 'Scribbles', avatarId: 'crayon' as const },
] as const;
