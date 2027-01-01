import type { DraftRecord, InternalRoom } from '../../shared/types.js';
import { RevisionConflictError, type PersistenceStore, type StoredAsset, type StoredAssetMeta } from './store.js';

export class MemoryStore implements PersistenceStore {
  readonly kind = 'memory' as const;
  private rooms = new Map<string, InternalRoom>();
  private codes = new Map<string, { roomId: string; expiresAt: number }>();
  private drafts = new Map<string, Map<string, DraftRecord>>();
  private assets = new Map<string, Map<string, StoredAsset>>();

  async saveRoom(room: InternalRoom, expectedRevision?: number): Promise<void> {
    const existing = this.rooms.get(room.roomId);
    if (expectedRevision !== undefined && existing && existing.revision !== expectedRevision) {
      throw new RevisionConflictError(room.roomId, expectedRevision, existing.revision);
    }
    this.rooms.set(room.roomId, structuredClone(room));
  }

  async getRoom(roomId: string): Promise<InternalRoom | null> {
    const found = this.rooms.get(roomId);
    return found ? structuredClone(found) : null;
  }

  async getRoomIdByCode(code: string): Promise<string | null> {
    const entry = this.codes.get(code.toUpperCase());
    if (!entry) return null;
    if (entry.expiresAt < Date.now()) {
      this.codes.delete(code.toUpperCase());
      return null;
    }
    return entry.roomId;
  }

  async setRoomCode(code: string, roomId: string, expiresAt: number): Promise<void> {
    this.codes.set(code.toUpperCase(), { roomId, expiresAt });
  }

  async deleteRoomCode(code: string): Promise<void> {
    this.codes.delete(code.toUpperCase());
  }

  async saveDraft(roomId: string, seatId: string, draft: DraftRecord): Promise<void> {
    let map = this.drafts.get(roomId);
    if (!map) {
      map = new Map();
      this.drafts.set(roomId, map);
    }
    map.set(seatId, structuredClone(draft));
  }

  async getDraft(roomId: string, seatId: string): Promise<DraftRecord | null> {
    const d = this.drafts.get(roomId)?.get(seatId);
    return d ? structuredClone(d) : null;
  }

  async getDraftsForRoom(roomId: string): Promise<DraftRecord[]> {
    const map = this.drafts.get(roomId);
    if (!map) return [];
    return [...map.values()].map((d) => structuredClone(d));
  }

  async deleteDraftsForRoom(roomId: string): Promise<void> {
    this.drafts.delete(roomId);
  }

  async saveAsset(roomId: string, assetId: string, meta: StoredAssetMeta, bytes: Buffer): Promise<void> {
    let map = this.assets.get(roomId);
    if (!map) {
      map = new Map();
      this.assets.set(roomId, map);
    }
    map.set(assetId, { meta: { ...meta }, bytes: Buffer.from(bytes) });
  }

  async getAsset(roomId: string, assetId: string): Promise<StoredAsset | null> {
    const a = this.assets.get(roomId)?.get(assetId);
    if (!a) return null;
    return { meta: { ...a.meta }, bytes: Buffer.from(a.bytes) };
  }

  async deleteAssetsForRoom(roomId: string): Promise<void> {
    this.assets.delete(roomId);
  }

  async deleteRoomFull(roomId: string, code: string): Promise<void> {
    this.rooms.delete(roomId);
    this.codes.delete(code.toUpperCase());
    this.drafts.delete(roomId);
    this.assets.delete(roomId);
  }

  async listExpiredRoomIds(nowMs: number): Promise<Array<{ roomId: string; code: string }>> {
    const out: Array<{ roomId: string; code: string }> = [];
    for (const room of this.rooms.values()) {
      if (room.expiresAt <= nowMs) {
        out.push({ roomId: room.roomId, code: room.code });
      }
    }
    return out;
  }
}
