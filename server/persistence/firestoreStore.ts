import { reserveGeminiBudget, type GeminiReservation } from '../geminiBudget.js';
import { initializeApp, getApps, applicationDefault } from 'firebase-admin/app';
import { initializeFirestore, type Firestore } from 'firebase-admin/firestore';
import { FIRESTORE_CHUNK_BYTES } from '../../shared/constants.js';
import type { DraftRecord, InternalRoom } from '../../shared/types.js';
import { RevisionConflictError, type PersistenceStore, type StoredAsset, type StoredAssetMeta } from './store.js';

export interface FirebaseConfigFile {
  projectId: string;
  firestoreDatabaseId: string;
}

const FIRESTORE_READ_TIMEOUT_MS = 8_000;
const FIRESTORE_WRITE_TIMEOUT_MS = 4_500;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Firestore operation timed out after ${ms}ms (${label})`));
    }, ms);
    timer.unref?.();
    promise.then(
      (val) => {
        if (timer) clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        if (timer) clearTimeout(timer);
        reject(err);
      }
    );
  });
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
    // Use HTTP/1.1 REST transport to avoid Cloud Run gRPC HTTP/2 channel stalls
    this.db = initializeFirestore(app, { preferRest: true }, config.firestoreDatabaseId);
  }

  async reserveGeminiCall(reservation: GeminiReservation): Promise<boolean> {
    // Dedicated server-only documents. Round counter spans midnight; daily
    // counter spans rooms/revisions/instances. Never store clue or image content.
    const day = this.db.collection('geminiBotBudgetDays').doc(reservation.day);
    const round = this.db.collection('geminiBotBudgetRounds').doc(reservation.roundKey);
    try {
      return await withTimeout(this.db.runTransaction(async tx => {
        const [d, r] = await Promise.all([tx.get(day), tx.get(round)]);
        const next = reserveGeminiBudget(reservation,
          d.exists ? {used:d.data()?.used} : undefined,
          r.exists ? {tasks:r.data()?.tasks} : undefined);
        if (!next) return false;
        tx.set(day,{...next.day, day:reservation.day, updatedAt:Date.now()});
        tx.set(round,{...next.round, updatedAt:Date.now()});
        return true;
      }), FIRESTORE_WRITE_TIMEOUT_MS,'reserveGeminiCall');
    } catch { return false; } // Ambiguous writes consume budget; never call on uncertainty.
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
      await withTimeout(ref.set(payload), FIRESTORE_WRITE_TIMEOUT_MS, 'saveRoom');
      return;
    }
    await withTimeout(
      this.db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (snap.exists) {
          const currentRev = Number(snap.data()?.revision ?? 0);
          if (currentRev !== expectedRevision) {
            throw new RevisionConflictError(room.roomId, expectedRevision, currentRev);
          }
        }
        tx.set(ref, payload);
      }),
      FIRESTORE_WRITE_TIMEOUT_MS,
      'saveRoomTx'
    );
  }

  async getRoom(roomId: string): Promise<InternalRoom | null> {
    const snap = await withTimeout(this.roomDoc(roomId).get(), FIRESTORE_READ_TIMEOUT_MS, 'getRoom');
    if (!snap.exists) return null;
    const raw = snap.data()?.stateJson;
    if (typeof raw !== 'string') return null;
    return JSON.parse(raw) as InternalRoom;
  }

  async getRoomIdByCode(code: string): Promise<string | null> {
    const snap = await withTimeout(this.codeDoc(code).get(), FIRESTORE_READ_TIMEOUT_MS, 'getRoomIdByCode');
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
    await withTimeout(
      this.codeDoc(code).set({
        code: code.toUpperCase(),
        roomId,
        expiresAt,
      }),
      FIRESTORE_WRITE_TIMEOUT_MS,
      'setRoomCode'
    );
  }

  async deleteRoomCode(code: string): Promise<void> {
    await withTimeout(this.codeDoc(code).delete(), FIRESTORE_WRITE_TIMEOUT_MS, 'deleteRoomCode').catch(() => {});
  }

  async saveDraft(roomId: string, seatId: string, draft: DraftRecord): Promise<void> {
    await withTimeout(
      this.draftsCol(roomId).doc(seatId).set({
        roomId,
        seatId,
        roundId: draft.roundId,
        step: draft.step,
        draftRevision: draft.draftRevision,
        updatedAt: draft.updatedAt,
        draftJson: JSON.stringify(draft),
      }),
      FIRESTORE_WRITE_TIMEOUT_MS,
      'saveDraft'
    );
  }

  async getDraft(roomId: string, seatId: string): Promise<DraftRecord | null> {
    const snap = await withTimeout(this.draftsCol(roomId).doc(seatId).get(), FIRESTORE_READ_TIMEOUT_MS, 'getDraft');
    if (!snap.exists) return null;
    const raw = snap.data()?.draftJson;
    if (typeof raw !== 'string') return null;
    return JSON.parse(raw) as DraftRecord;
  }

  async getDraftsForRoom(roomId: string): Promise<DraftRecord[]> {
    const snap = await withTimeout(this.draftsCol(roomId).get(), FIRESTORE_READ_TIMEOUT_MS, 'getDraftsForRoom');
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
    const snap = await withTimeout(this.draftsCol(roomId).get(), FIRESTORE_READ_TIMEOUT_MS, 'listDraftsForDelete');
    if (snap.empty) return;
    const batch = this.db.batch();
    for (const doc of snap.docs) batch.delete(doc.ref);
    await withTimeout(batch.commit(), FIRESTORE_WRITE_TIMEOUT_MS, 'deleteDraftsBatch');
  }

  async saveAsset(roomId: string, assetId: string, meta: StoredAssetMeta, bytes: Buffer): Promise<void> {
    const docRef = this.assetsCol(roomId).doc(assetId);
    if (bytes.length <= FIRESTORE_CHUNK_BYTES) {
      await withTimeout(
        docRef.set({
          ...meta,
          chunkCount: 0,
          bytes,
        }),
        FIRESTORE_WRITE_TIMEOUT_MS,
        'saveAsset'
      );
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
    await withTimeout(batch.commit(), FIRESTORE_WRITE_TIMEOUT_MS, 'saveAssetChunked');
  }

  async getAsset(roomId: string, assetId: string): Promise<StoredAsset | null> {
    const docRef = this.assetsCol(roomId).doc(assetId);
    const snap = await withTimeout(docRef.get(), FIRESTORE_READ_TIMEOUT_MS, 'getAsset');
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
    const chunksSnap = await withTimeout(
      docRef.collection('chunks').orderBy('index', 'asc').get(),
      FIRESTORE_READ_TIMEOUT_MS,
      'getAssetChunks'
    );
    const parts: Buffer[] = [];
    for (const c of chunksSnap.docs) {
      const b = c.data()?.bytes;
      if (b) parts.push(Buffer.from(b));
    }
    if (parts.length !== chunkCount) return null;
    return { meta, bytes: Buffer.concat(parts) };
  }

  async deleteAssetsForRoom(roomId: string): Promise<void> {
    const snap = await withTimeout(this.assetsCol(roomId).get(), FIRESTORE_READ_TIMEOUT_MS, 'listAssetsForDelete');
    if (snap.empty) return;
    for (const doc of snap.docs) {
      const chunkCount = Number(doc.data()?.chunkCount ?? 0);
      if (chunkCount > 0) {
        const chunksSnap = await withTimeout(doc.ref.collection('chunks').get(), FIRESTORE_READ_TIMEOUT_MS, 'listChunksForDelete');
        const cb = this.db.batch();
        for (const c of chunksSnap.docs) cb.delete(c.ref);
        await withTimeout(cb.commit(), FIRESTORE_WRITE_TIMEOUT_MS, 'deleteChunksBatch');
      }
      await withTimeout(doc.ref.delete(), FIRESTORE_WRITE_TIMEOUT_MS, 'deleteAssetDoc');
    }
  }

  async deleteRoomFull(roomId: string, code: string): Promise<void> {
    await this.deleteDraftsForRoom(roomId);
    await this.deleteAssetsForRoom(roomId);
    await Promise.all([
      withTimeout(this.roomDoc(roomId).delete(), FIRESTORE_WRITE_TIMEOUT_MS, 'deleteRoomDoc').catch(() => {}),
      this.deleteRoomCode(code),
    ]);
  }

  async listExpiredRoomIds(nowMs: number): Promise<Array<{ roomId: string; code: string }>> {
    const snap = await withTimeout(
      this.db
        .collection('rooms')
        .where('expiresAt', '<=', nowMs)
        .limit(50)
        .get(),
      FIRESTORE_READ_TIMEOUT_MS,
      'listExpiredRoomIds'
    );
    return snap.docs.map((doc) => ({
      roomId: String(doc.data()?.roomId ?? doc.id),
      code: String(doc.data()?.code ?? ''),
    }));
  }
}
