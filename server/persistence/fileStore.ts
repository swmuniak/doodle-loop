import fs from 'node:fs/promises';
import path from 'node:path';
import type { DraftRecord, InternalRoom } from '../../shared/types.js';
import { RevisionConflictError, type PersistenceStore, type StoredAsset, type StoredAssetMeta } from './store.js';

function safeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '_');
}

async function writeAtomic(filePath: string, data: Buffer | string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, filePath);
}

export class FileStore implements PersistenceStore {
  readonly kind = 'file' as const;
  private readonly roomsDir: string;
  private readonly codesDir: string;

  constructor(private readonly rootDir: string) {
    this.roomsDir = path.join(rootDir, 'rooms');
    this.codesDir = path.join(rootDir, 'codes');
  }

  private roomPath(roomId: string): string {
    return path.join(this.roomsDir, safeId(roomId), 'room.json');
  }

  private codePath(code: string): string {
    return path.join(this.codesDir, `${safeId(code.toUpperCase())}.json`);
  }

  private draftsDir(roomId: string): string {
    return path.join(this.roomsDir, safeId(roomId), 'drafts');
  }

  private assetsDir(roomId: string): string {
    return path.join(this.roomsDir, safeId(roomId), 'assets');
  }

  async saveRoom(room: InternalRoom, expectedRevision?: number): Promise<void> {
    if (expectedRevision !== undefined) {
      const existing = await this.getRoom(room.roomId);
      if (existing && existing.revision !== expectedRevision) {
        throw new RevisionConflictError(room.roomId, expectedRevision, existing.revision);
      }
    }
    await writeAtomic(this.roomPath(room.roomId), JSON.stringify(room));
  }

  async getRoom(roomId: string): Promise<InternalRoom | null> {
    try {
      const raw = await fs.readFile(this.roomPath(roomId), 'utf8');
      return JSON.parse(raw) as InternalRoom;
    } catch {
      return null;
    }
  }

  async getRoomIdByCode(code: string): Promise<string | null> {
    try {
      const raw = await fs.readFile(this.codePath(code), 'utf8');
      const data = JSON.parse(raw) as { roomId: string; expiresAt: number };
      if (data.expiresAt < Date.now()) {
        await this.deleteRoomCode(code);
        return null;
      }
      return data.roomId;
    } catch {
      return null;
    }
  }

  async setRoomCode(code: string, roomId: string, expiresAt: number): Promise<void> {
    await writeAtomic(this.codePath(code), JSON.stringify({ roomId, expiresAt }));
  }

  async deleteRoomCode(code: string): Promise<void> {
    await fs.rm(this.codePath(code), { force: true });
  }

  async saveDraft(roomId: string, seatId: string, draft: DraftRecord): Promise<void> {
    const file = path.join(this.draftsDir(roomId), `${safeId(seatId)}.json`);
    await writeAtomic(file, JSON.stringify(draft));
  }

  async getDraft(roomId: string, seatId: string): Promise<DraftRecord | null> {
    try {
      const raw = await fs.readFile(path.join(this.draftsDir(roomId), `${safeId(seatId)}.json`), 'utf8');
      return JSON.parse(raw) as DraftRecord;
    } catch {
      return null;
    }
  }

  async getDraftsForRoom(roomId: string): Promise<DraftRecord[]> {
    try {
      const entries = await fs.readdir(this.draftsDir(roomId));
      const out: DraftRecord[] = [];
      for (const file of entries) {
        if (!file.endsWith('.json')) continue;
        const raw = await fs.readFile(path.join(this.draftsDir(roomId), file), 'utf8');
        out.push(JSON.parse(raw) as DraftRecord);
      }
      return out;
    } catch {
      return [];
    }
  }

  async deleteDraftsForRoom(roomId: string): Promise<void> {
    await fs.rm(this.draftsDir(roomId), { recursive: true, force: true });
  }

  async saveAsset(roomId: string, assetId: string, meta: StoredAssetMeta, bytes: Buffer): Promise<void> {
    const dir = this.assetsDir(roomId);
    await writeAtomic(path.join(dir, `${safeId(assetId)}.meta.json`), JSON.stringify(meta));
    await writeAtomic(path.join(dir, `${safeId(assetId)}.bin`), bytes);
  }

  async getAsset(roomId: string, assetId: string): Promise<StoredAsset | null> {
    try {
      const dir = this.assetsDir(roomId);
      const [metaRaw, bytes] = await Promise.all([
        fs.readFile(path.join(dir, `${safeId(assetId)}.meta.json`), 'utf8'),
        fs.readFile(path.join(dir, `${safeId(assetId)}.bin`)),
      ]);
      return { meta: JSON.parse(metaRaw) as StoredAssetMeta, bytes };
    } catch {
      return null;
    }
  }

  async deleteAssetsForRoom(roomId: string): Promise<void> {
    await fs.rm(this.assetsDir(roomId), { recursive: true, force: true });
  }

  async deleteRoomFull(roomId: string, code: string): Promise<void> {
    await Promise.all([
      fs.rm(path.join(this.roomsDir, safeId(roomId)), { recursive: true, force: true }),
      this.deleteRoomCode(code),
    ]);
  }

  async listExpiredRoomIds(nowMs: number): Promise<Array<{ roomId: string; code: string }>> {
    const out: Array<{ roomId: string; code: string }> = [];
    try {
      const entries = await fs.readdir(this.roomsDir);
      for (const id of entries) {
        const room = await this.getRoom(id);
        if (room && room.expiresAt <= nowMs) {
          out.push({ roomId: room.roomId, code: room.code });
        }
      }
    } catch {
      return out;
    }
    return out;
  }
}
