import type { DraftRecord, PlayerSnapshot, TvSnapshot } from '@shared/types';

export interface ApiError extends Error {
  status: number;
  code: string;
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const err = new Error(String(data.message ?? 'Request failed')) as ApiError;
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
  const res = await fetch('/api/rooms', { method: 'POST' });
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
}> {
  const res = await fetch(`/api/rooms/by-code/${encodeURIComponent(code)}`);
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
  const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/join`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ nickname, avatarId }),
  });
  return parseJsonOrThrow(res);
}

export async function rejoinRoom(
  roomId: string,
  token: string
): Promise<{
  snapshot: TvSnapshot | PlayerSnapshot;
  draft: DraftRecord | null;
}> {
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/rejoin`, {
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
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/actions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(action),
  });
  return parseJsonOrThrow(res);
}

export async function saveDraft(
  roomId: string,
  token: string,
  payload: Record<string, unknown>
): Promise<{ ok: true; draftRevision: number; savedAt: number; assetId?: string }> {
  const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/draft`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}

export async function fetchAuthorizedAssetBlob(url: string, token: string): Promise<Blob> {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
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
