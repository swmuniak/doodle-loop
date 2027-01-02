import type { GeminiReservation } from '../geminiBudget.js';
import type { DraftRecord, InternalRoom } from '../../shared/types.js';
import { MemoryStore } from './memoryStore.js';
import {
  RevisionConflictError,
  type PersistenceStore,
  type StoredAsset,
  type StoredAssetMeta,
} from './store.js';

export class ResilientStore implements PersistenceStore {
  readonly kind: PersistenceStore['kind'];
  private readonly fallback = new MemoryStore();
  private writePausedUntil = 0;
  private degradedReason: string | null = null;
  private readonly deletedRoomIds = new Set<string>();
  private readonly deletedCodes = new Set<string>();

  constructor(
    private readonly primary: PersistenceStore,
    private readonly cooldownMs = 5 * 60 * 1000
  ) {
    this.kind = primary.kind;
  }

  getHealthMeta(): { degraded: boolean; reason: string | null } {
    return {
      degraded: Date.now() < this.writePausedUntil,
      reason: Date.now() < this.writePausedUntil ? this.degradedReason : null,
    };
  }

  private tripWriteBreaker(op: string, err: unknown): void {
    const msg = err instanceof Error ? err.message.slice(0, 160) : 'Primary store write unavailable';
    this.writePausedUntil = Date.now() + this.cooldownMs;
    this.degradedReason = msg;
    console.error(`[ResilientStore] ${op} failed, using in-memory fallback for ${Math.round(this.cooldownMs / 1000)}s: ${msg}`);
  }

  private isPrimaryWriteAllowed(): boolean {
    return Date.now() >= this.writePausedUntil;
  }

  async reserveGeminiCall(reservation: GeminiReservation): Promise<boolean> {
    // Never use in-memory fallback for paid operations (would reset caps).
    if (!this.isPrimaryWriteAllowed() || !this.primary.reserveGeminiCall) return false;
    try { return await this.primary.reserveGeminiCall(reservation); } catch { return false; }
  }

  async saveRoom(room: InternalRoom, expectedRevision?: number): Promise<void> {
    this.deletedRoomIds.delete(room.roomId);
    this.deletedCodes.delete(room.code.toUpperCase());

    if (this.isPrimaryWriteAllowed()) {
      try {
        await this.primary.saveRoom(room, expectedRevision);
        await this.fallback.saveRoom(room);
        this.degradedReason = null;
        return;
      } catch (err) {
        if (err instanceof RevisionConflictError) throw err;
        this.tripWriteBreaker('saveRoom', err);
      }
    }
    await this.fallback.saveRoom(room, expectedRevision);
  }

  async getRoom(roomId: string): Promise<InternalRoom | null> {
    if (this.deletedRoomIds.has(roomId)) return null;
    const cached = await this.fallback.getRoom(roomId);
    if (cached) return cached;
    try {
      const found = await this.primary.getRoom(roomId);
      if (found && !this.deletedRoomIds.has(roomId)) {
        await this.fallback.saveRoom(found);
        return found;
      }
      return null;
    } catch {
      return null;
    }
  }

  async getRoomIdByCode(code: string): Promise<string | null> {
    const upper = code.toUpperCase();
    if (this.deletedCodes.has(upper)) return null;
    const cached = await this.fallback.getRoomIdByCode(upper);
    if (cached) return cached;
    try {
      const id = await this.primary.getRoomIdByCode(upper);
      if (id && !this.deletedRoomIds.has(id) && !this.deletedCodes.has(upper)) {
        await this.fallback.setRoomCode(upper, id, Date.now() + 2 * 60 * 60 * 1000);
        return id;
      }
      return null;
    } catch {
      return null;
    }
  }

  async setRoomCode(code: string, roomId: string, expiresAt: number): Promise<void> {
    const upper = code.toUpperCase();
    this.deletedCodes.delete(upper);
    if (this.isPrimaryWriteAllowed()) {
      try {
        await this.primary.setRoomCode(upper, roomId, expiresAt);
      } catch (err) {
        this.tripWriteBreaker('setRoomCode', err);
      }
    }
    await this.fallback.setRoomCode(upper, roomId, expiresAt);
  }

  async deleteRoomCode(code: string): Promise<void> {
    const upper = code.toUpperCase();
    this.deletedCodes.add(upper);
    await this.fallback.deleteRoomCode(upper);
    if (this.isPrimaryWriteAllowed()) {
      try {
        await this.primary.deleteRoomCode(upper);
      } catch (err) {
        this.tripWriteBreaker('deleteRoomCode', err);
      }
    }
  }

  async saveDraft(roomId: string, seatId: string, draft: DraftRecord): Promise<void> {
    if (this.isPrimaryWriteAllowed()) {
      try {
        await this.primary.saveDraft(roomId, seatId, draft);
      } catch (err) {
        this.tripWriteBreaker('saveDraft', err);
      }
    }
    await this.fallback.saveDraft(roomId, seatId, draft);
  }

  async getDraft(roomId: string, seatId: string): Promise<DraftRecord | null> {
    if (this.deletedRoomIds.has(roomId)) return null;
    const cached = await this.fallback.getDraft(roomId, seatId);
    if (cached) return cached;
    try {
      const found = await this.primary.getDraft(roomId, seatId);
      if (found) {
        await this.fallback.saveDraft(roomId, seatId, found);
        return found;
      }
      return null;
    } catch {
      return null;
    }
  }

  async getDraftsForRoom(roomId: string): Promise<DraftRecord[]> {
    if (this.deletedRoomIds.has(roomId)) return [];
    const cached = await this.fallback.getDraftsForRoom(roomId);
    if (cached.length > 0) return cached;
    try {
      const list = await this.primary.getDraftsForRoom(roomId);
      for (const d of list) {
        await this.fallback.saveDraft(roomId, d.seatId, d);
      }
      return list;
    } catch {
      return [];
    }
  }

  async deleteDraftsForRoom(roomId: string): Promise<void> {
    if (this.isPrimaryWriteAllowed()) {
      try {
        await this.primary.deleteDraftsForRoom(roomId);
      } catch (err) {
        this.tripWriteBreaker('deleteDraftsForRoom', err);
      }
    }
    await this.fallback.deleteDraftsForRoom(roomId);
  }

  async saveAsset(
    roomId: string,
    assetId: string,
    meta: StoredAssetMeta,
    bytes: Buffer
  ): Promise<void> {
    if (this.isPrimaryWriteAllowed()) {
      try {
        await this.primary.saveAsset(roomId, assetId, meta, bytes);
      } catch (err) {
        this.tripWriteBreaker('saveAsset', err);
      }
    }
    await this.fallback.saveAsset(roomId, assetId, meta, bytes);
  }

  async getAsset(roomId: string, assetId: string): Promise<StoredAsset | null> {
    if (this.deletedRoomIds.has(roomId)) return null;
    const cached = await this.fallback.getAsset(roomId, assetId);
    if (cached) return cached;
    try {
      const found = await this.primary.getAsset(roomId, assetId);
      if (found) {
        await this.fallback.saveAsset(roomId, assetId, found.meta, found.bytes);
        return found;
      }
      return null;
    } catch {
      return null;
    }
  }

  async deleteAssetsForRoom(roomId: string): Promise<void> {
    if (this.isPrimaryWriteAllowed()) {
      try {
        await this.primary.deleteAssetsForRoom(roomId);
      } catch (err) {
        this.tripWriteBreaker('deleteAssetsForRoom', err);
      }
    }
    await this.fallback.deleteAssetsForRoom(roomId);
  }

  async deleteRoomFull(roomId: string, code: string): Promise<void> {
    this.deletedRoomIds.add(roomId);
    this.deletedCodes.add(code.toUpperCase());
    await this.fallback.deleteRoomFull(roomId, code);
    if (this.isPrimaryWriteAllowed()) {
      try {
        await this.primary.deleteRoomFull(roomId, code);
      } catch (err) {
        this.tripWriteBreaker('deleteRoomFull', err);
      }
    }
  }

  async listExpiredRoomIds(nowMs: number): Promise<Array<{ roomId: string; code: string }>> {
    const byId = new Map<string, { roomId: string; code: string }>();
    const local = await this.fallback.listExpiredRoomIds(nowMs);
    for (const item of local) {
      if (!this.deletedRoomIds.has(item.roomId)) byId.set(item.roomId, item);
    }
    if (this.isPrimaryWriteAllowed()) {
      try {
        const remote = await this.primary.listExpiredRoomIds(nowMs);
        for (const item of remote) {
          if (!this.deletedRoomIds.has(item.roomId)) byId.set(item.roomId, item);
        }
      } catch {
        // Ignore read error during sweep
      }
    }
    return [...byId.values()];
  }
}
