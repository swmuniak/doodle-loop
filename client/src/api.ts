import type { AvatarId, DraftRecord, PlayerSnapshot, TvSnapshot } from '@shared/types';

export interface ApiError extends Error {
  status: number;
  code: string;
}

export interface RejoinableSeat {
  seatId: string;
  nickname: string;
  avatarId: AvatarId;
}

export interface LastPlayerSession {
  code: string;
  roomId: string;
  seatId: string;
  nickname: string;
}

const DEFAULT_FETCH_TIMEOUT_MS = 12_000;
const LAST_PLAYER_KEY = 'doodleloop:last-player';

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = DEFAULT_FETCH_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      const timeoutErr = new Error('Connection timed out. Please tap to retry.') as ApiError;
      timeoutErr.status = 504;
      timeoutErr.code = 'TIMEOUT';
      throw timeoutErr;
    }
    const netErr = new Error('Could not reach the game server. Check your connection and retry.') as ApiError;
    netErr.status = 0;
    netErr.code = 'NETWORK_ERROR';
    throw netErr;
  } finally {
    clearTimeout(timer);
  }
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const fallback =
      res.status === 504 || res.status === 503 || res.status === 502
        ? 'The game server took too long to respond. Please retry.'
        : 'Request failed';
    const err = new Error(String(data.message ?? fallback)) as ApiError;
    err.status = res.status;
    err.code = String(data.error ?? 'REQUEST_FAILED');
    throw err;
  }
  return data as T;
}

export async function createRoom(): Promise<{
  roomId: string;
  code: string;
  hostControlToken: string;
  displayOnlyToken: string;
  joinUrl: string;
  watchUrl: string;
  snapshot: TvSnapshot;
}> {
  const res = await fetchWithTimeout('/api/rooms', { method: 'POST' });
  return parseJsonOrThrow(res);
}

export async function lookupRoomByCode(code: string): Promise<{
  exists: boolean;
  roomId?: string;
  code?: string;
  phase?: string;
  playerCount?: number;
  maxPlayers: number;
  full?: boolean;
  rejoinableSeats?: RejoinableSeat[];
}> {
  const res = await fetchWithTimeout(`/api/rooms/by-code/${encodeURIComponent(code)}`, {
    cache: 'no-store',
  });
  return parseJsonOrThrow(res);
}

export async function joinRoom(
  code: string,
  nickname: string,
  avatarId: string
): Promise<{
  roomId: string;
  seatId: string;
  seatToken: string;
  snapshot: PlayerSnapshot;
}> {
  const res = await fetchWithTimeout(`/api/rooms/${encodeURIComponent(code)}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname, avatarId }),
  });
  return parseJsonOrThrow(res);
}

export async function requestSeatReclaim(
  code: string,
  seatId: string
): Promise<{
  roomId: string;
  requestId: string;
  nickname: string;
  avatarId: AvatarId;
}> {
  const res = await fetchWithTimeout(`/api/rooms/${encodeURIComponent(code)}/reclaim-request`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ seatId }),
  });
  return parseJsonOrThrow(res);
}

export async function pollReclaimStatus(
  roomId: string,
  requestId: string
): Promise<{
  status: 'pending' | 'approved' | 'denied';
  seatId?: string;
  seatToken?: string;
  snapshot?: PlayerSnapshot;
  draft?: DraftRecord | null;
}> {
  const res = await fetchWithTimeout(
    `/api/rooms/${encodeURIComponent(roomId)}/reclaim-status/${encodeURIComponent(requestId)}`,
    { cache: 'no-store' },
    10_000
  );
  return parseJsonOrThrow(res);
}

export async function rejoinRoom(
  roomId: string,
  token: string
): Promise<{
  snapshot: TvSnapshot | PlayerSnapshot;
  draft: DraftRecord | null;
}> {
  const res = await fetchWithTimeout(`/api/rooms/${encodeURIComponent(roomId)}/rejoin`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  return parseJsonOrThrow(res);
}

export async function sendRoomAction<T extends TvSnapshot | PlayerSnapshot>(
  roomId: string,
  token: string,
  action: Record<string, unknown>
): Promise<{ ok: true; snapshot: T; extra?: Record<string, unknown> }> {
  const res = await fetchWithTimeout(`/api/rooms/${encodeURIComponent(roomId)}/actions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(action),
  }, 15_000);
  return parseJsonOrThrow(res);
}

export async function saveDraft(
  roomId: string,
  token: string,
  payload: Record<string, unknown>
): Promise<{ ok: true; draftRevision: number; savedAt: number; assetId?: string }> {
  const res = await fetchWithTimeout(`/api/rooms/${encodeURIComponent(roomId)}/draft`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  }, 15_000);
  return parseJsonOrThrow(res);
}

export async function fetchAuthorizedAssetBlob(url: string, token: string): Promise<Blob> {
  const res = await fetchWithTimeout(url, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  }, 15_000);
  if (!res.ok) {
    throw new Error(`Asset unavailable (${res.status})`);
  }
  return res.blob();
}

// Local credential storage scoped by room code (keeps TV host, display, and player credentials isolated)
export function saveSessionCred(key: string, data: Record<string, string>): void {
  try {
    localStorage.setItem(`doodleloop:${key}`, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadSessionCred(key: string): Record<string, string> | null {
  try {
    const raw = localStorage.getItem(`doodleloop:${key}`);
    return raw ? (JSON.parse(raw) as Record<string, string>) : null;
  } catch {
    return null;
  }
}

export function clearSessionCred(key: string): void {
  try {
    localStorage.removeItem(`doodleloop:${key}`);
  } catch {
    // Ignore
  }
}

export function saveLastPlayerSession(session: LastPlayerSession): void {
  try {
    localStorage.setItem(LAST_PLAYER_KEY, JSON.stringify(session));
  } catch {
    // Ignore
  }
}

export function loadLastPlayerSession(): LastPlayerSession | null {
  try {
    const raw = localStorage.getItem(LAST_PLAYER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LastPlayerSession>;
    if (!parsed.code || !parsed.roomId || !parsed.seatId || !parsed.nickname) return null;
    return parsed as LastPlayerSession;
  } catch {
    return null;
  }
}

export function clearLastPlayerSession(expectedCode?: string): void {
  try {
    if (expectedCode) {
      const cur = loadLastPlayerSession();
      if (cur && cur.code.toUpperCase() !== expectedCode.toUpperCase()) return;
    }
    localStorage.removeItem(LAST_PLAYER_KEY);
  } catch {
    // Ignore
  }
}
