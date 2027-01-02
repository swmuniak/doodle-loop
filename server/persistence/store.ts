import type { GeminiReservation } from '../geminiBudget.js';
import type { DraftRecord, InternalRoom } from '../../shared/types.js';

export interface StoredAssetMeta {
  assetId: string;
  roomId: string;
  roundId: string;
  step: number;
  seatId: string;
  mime: 'image/png' | 'image/webp';
  sizeBytes: number;
  createdAt: number;
  isDraft: boolean;
}

export interface StoredAsset {
  meta: StoredAssetMeta;
  bytes: Buffer;
}

export interface PersistenceStore {
  readonly kind: 'firestore' | 'file' | 'memory';
  /** Reserve paid bot work durably before starting an external request. Unsupported stores deny. */
  reserveGeminiCall?(reservation: GeminiReservation): Promise<boolean>;
  saveRoom(room: InternalRoom, expectedRevision?: number): Promise<void>;
  getRoom(roomId: string): Promise<InternalRoom | null>;
  getRoomIdByCode(code: string): Promise<string | null>;
  setRoomCode(code: string, roomId: string, expiresAt: number): Promise<void>;
  deleteRoomCode(code: string): Promise<void>;
  saveDraft(roomId: string, seatId: string, draft: DraftRecord): Promise<void>;
  getDraft(roomId: string, seatId: string): Promise<DraftRecord | null>;
  getDraftsForRoom(roomId: string): Promise<DraftRecord[]>;
  deleteDraftsForRoom(roomId: string): Promise<void>;
  saveAsset(roomId: string, assetId: string, meta: StoredAssetMeta, bytes: Buffer): Promise<void>;
  getAsset(roomId: string, assetId: string): Promise<StoredAsset | null>;
  deleteAssetsForRoom(roomId: string): Promise<void>;
  deleteRoomFull(roomId: string, code: string): Promise<void>;
  listExpiredRoomIds(nowMs: number): Promise<Array<{ roomId: string; code: string }>>;
}

export class RevisionConflictError extends Error {
  constructor(roomId: string, expected: number, actual: number) {
    super(`Revision conflict on room ${roomId}: expected ${expected}, got ${actual}`);
    this.name = 'RevisionConflictError';
  }
}
