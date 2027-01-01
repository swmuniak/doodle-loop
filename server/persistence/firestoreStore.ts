import { initializeApp, getApps, applicationDefault } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { FIRESTORE_CHUNK_BYTES } from '../../shared/constants.js';
import type { DraftRecord, InternalRoom } from '../../shared/types.js';
import { RevisionConflictError, type PersistenceStore, type StoredAsset, type StoredAssetMeta } from './store.js';

export interface FirebaseConfigFile {
  projectId: string;
  firestoreDatabaseId: string;
}

export class FirestoreStore implements PersistenceStore {
  readonly kind = 'firestore' as const;
  private readonly db: Firestore;

  constructor(config: FirebaseConfigFile) {
    const app =
      getApps().length > 0
        ? getApps()[0]
        : initializeApp({
            credential: applicationDefault(),
            projectId: config.projectId,
          });
    this.db = getFirestore(app, config.firestoreDatabaseId);
  }

  private roomDoc(roomId: string) {
    return this.db.collection('rooms').doc(roomId);
  }

  private codeDoc(code: string) {
    return this.db.collection('roomCodes').doc(code.toUpperCase());
  }

  private draftsCol(roomId: string) {
    return this.roomDoc(roomId).collection('drafts');
  }

  private assetsCol(roomId: string) {
    return this.roomDoc(roomId).collection('assets');
  }

  async saveRoom(room: InternalRoom, expectedRevision?: number): Promise<void> {
    const ref = this.roomDoc(room.roomId);
    const payload = {
      roomId: room.roomId,
      code: room.code,
      phase: room.phase,
      revision: room.revision,
      expiresAt: room.expiresAt,
      updatedAt: room.updatedAt,
      stateJson: JSON.stringify(room),
    };
    if (expectedRevision === undefined) {
      await ref.set(payload);
      return;
    }
    await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists) {
        const currentRev = Number(snap.data()?.revision ?? 0);
        if (currentRev !== expectedRevision) {
          throw new RevisionConflictError(room.roomId, expectedRevision, currentRev);
        }
      }
      tx.set(ref, payload);
    });
  }

  async getRoom(roomId: string): Promise<InternalRoom | null> {
    const snap = await this.roomDoc(roomId).get();
    if (!snap.exists) return null;
    const raw = snap.data()?.stateJson;
    if (typeof raw !== 'string') return null;
    return JSON.parse(raw) as InternalRoom;
  }

  async getRoomIdByCode(code: string): Promise<string | null> {
    const snap = await this.codeDoc(code).get();
    if (!snap.exists) return null;
    const data = snap.data();
    if (!data || typeof data.roomId !== 'string') return null;
    if (Number(data.expiresAt ?? 0) < Date.now()) {
      await this.deleteRoomCode(code);
      return null;
    }
    return data.roomId;
  }

  async setRoomCode(code: string, roomId: string, expiresAt: number): Promise<void> {
    await this.codeDoc(code).set({
      code: code.toUpperCase(),
      roomId,
      expiresAt,
    });
  }

  async deleteRoomCode(code: string): Promise<void> {
    await this.codeDoc(code).delete().catch(() => {});
  }

  async saveDraft(roomId: string, seatId: string, draft: DraftRecord): Promise<void> {
    await this.draftsCol(roomId).doc(seatId).set({
      roomId,
      seatId,
      roundId: draft.roundId,
      step: draft.step,
      draftRevision: draft.draftRevision,
      updatedAt: draft.updatedAt,
      draftJson: JSON.stringify(draft),
    });
  }

  async getDraft(roomId: string, seatId: string): Promise<DraftRecord | null> {
    const snap = await this.draftsCol(roomId).doc(seatId).get();
    if (!snap.exists) return null;
    const raw = snap.data()?.draftJson;
    if (typeof raw !== 'string') return null;
    return JSON.parse(raw) as DraftRecord;
  }

  async getDraftsForRoom(roomId: string): Promise<DraftRecord[]> {
    const snap = await this.draftsCol(roomId).get();
    const out: DraftRecord[] = [];
    for (const doc of snap.docs) {
      const raw = doc.data()?.draftJson;
      if (typeof raw === 'string') {
        out.push(JSON.parse(raw) as DraftRecord);
      }
    }
    return out;
  }

  async deleteDraftsForRoom(roomId: string): Promise<void> {
    const snap = await this.draftsCol(roomId).get();
    if (snap.empty) return;
    const batch = this.db.batch();
    for (const doc of snap.docs) batch.delete(doc.ref);
    await batch.commit();
  }

  async saveAsset(roomId: string, assetId: string, meta: StoredAssetMeta, bytes: Buffer): Promise<void> {
    const docRef = this.assetsCol(roomId).doc(assetId);
    if (bytes.length <= FIRESTORE_CHUNK_BYTES) {
      await docRef.set({
        ...meta,
        chunkCount: 0,
        bytes,
      });
      return;
    }

    const chunkCount = Math.ceil(bytes.length / FIRESTORE_CHUNK_BYTES);
    const batch = this.db.batch();
    batch.set(docRef, {
      ...meta,
      chunkCount,
    });
    for (let i = 0; i < chunkCount; i++) {
      const slice = bytes.subarray(i * FIRESTORE_CHUNK_BYTES, (i + 1) * FIRESTORE_CHUNK_BYTES);
      batch.set(docRef.collection('chunks').doc(String(i)), {
        index: i,
        bytes: slice,
      });
    }
    await batch.commit();
  }

  async getAsset(roomId: string, assetId: string): Promise<StoredAsset | null> {
    const docRef = this.assetsCol(roomId).doc(assetId);
    const snap = await docRef.get();
    if (!snap.exists) return null;
    const data = snap.data();
    if (!data) return null;
    const meta: StoredAssetMeta = {
      assetId: String(data.assetId),
      roomId: String(data.roomId),
      roundId: String(data.roundId),
      step: Number(data.step),
      seatId: String(data.seatId),
      mime: data.mime === 'image/webp' ? 'image/webp' : 'image/png',
      sizeBytes: Number(data.sizeBytes),
      createdAt: Number(data.createdAt),
      isDraft: Boolean(data.isDraft),
    };
    const chunkCount = Number(data.chunkCount ?? 0);
    if (chunkCount === 0 && data.bytes) {
      return { meta, bytes: Buffer.from(data.bytes) };
    }
    const chunksSnap = await docRef.collection('chunks').orderBy('index', 'asc').get();
    const parts: Buffer[] = [];
    for (const c of chunksSnap.docs) {
      const b = c.data()?.bytes;
      if (b) parts.push(Buffer.from(b));
    }
    if (parts.length !== chunkCount) return null;
    return { meta, bytes: Buffer.concat(parts) };
  }

  async deleteAssetsForRoom(roomId: string): Promise<void> {
    const snap = await this.assetsCol(roomId).get();
    if (snap.empty) return;
    for (const doc of snap.docs) {
      const chunkCount = Number(doc.data()?.chunkCount ?? 0);
      if (chunkCount > 0) {
        const chunksSnap = await doc.ref.collection('chunks').get();
        const cb = this.db.batch();
        for (const c of chunksSnap.docs) cb.delete(c.ref);
        await cb.commit();
      }
      await doc.ref.delete();
    }
  }

  async deleteRoomFull(roomId: string, code: string): Promise<void> {
    await this.deleteDraftsForRoom(roomId);
    await this.deleteAssetsForRoom(roomId);
    await Promise.all([
      this.roomDoc(roomId).delete().catch(() => {}),
      this.deleteRoomCode(code),
    ]);
  }

  async listExpiredRoomIds(nowMs: number): Promise<Array<{ roomId: string; code: string }>> {
    const snap = await this.db
      .collection('rooms')
      .where('expiresAt', '<=', nowMs)
      .limit(50)
      .get();
    return snap.docs.map((doc) => ({
      roomId: String(doc.data()?.roomId ?? doc.id),
      code: String(doc.data()?.code ?? ''),
    }));
  }
}
