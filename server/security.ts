import crypto from 'node:crypto';
import type { Request } from 'express';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH } from '../shared/constants.js';

export function generateOpaqueToken(): string {
  // 24 bytes = 192 bits of entropy (>= 128 bits required)
  return crypto.randomBytes(24).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf8').digest('hex');
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function generateRoomCode(): string {
  let code = '';
  const bytes = crypto.randomBytes(ROOM_CODE_LENGTH * 2);
  let i = 0;
  while (code.length < ROOM_CODE_LENGTH) {
    const b = bytes[i % bytes.length];
    if (i >= bytes.length) {
      code += ROOM_CODE_ALPHABET[crypto.randomInt(ROOM_CODE_ALPHABET.length)];
    } else {
      const idx = b % ROOM_CODE_ALPHABET.length;
      code += ROOM_CODE_ALPHABET[idx];
    }
    i++;
  }
  return code;
}

export function normalizeRoomCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, ROOM_CODE_LENGTH);
}

export function sanitizePlainText(input: unknown, maxLen: number): string {
  if (typeof input !== 'string') return '';
  return input
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function extractBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (!auth || typeof auth !== 'string') return null;
  const parts = auth.split(' ');
  if (parts.length === 2 && parts[0].toLowerCase() === 'bearer' && parts[1].length >= 16) {
    return parts[1];
  }
  return null;
}

export function getClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length > 0) {
    return xff.split(',')[0].trim();
  }
  return req.socket.remoteAddress ?? 'unknown';
}

export function validateOrigin(
  originHeader: string | undefined,
  hostHeader: string | undefined,
  forwardedHostHeader?: string | undefined
): boolean {
  if (!originHeader) return true; // non-browser clients / same-origin navigation
  let parsed: URL;
  try {
    parsed = new URL(originHeader);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  const hostname = parsed.hostname.toLowerCase();
  // Local dev allowance
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]') {
    return true;
  }
  const candidates = new Set<string>();
  if (hostHeader) {
    candidates.add(hostHeader.split(',')[0].trim().split(':')[0].toLowerCase());
  }
  if (forwardedHostHeader) {
    candidates.add(forwardedHostHeader.split(',')[0].trim().split(':')[0].toLowerCase());
  }
  if (candidates.size === 0) return false;
  return candidates.has(hostname);
}

export class SlidingWindowRateLimiter {
  private buckets = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number
  ) {}

  allow(key: string, nowMs = Date.now()): boolean {
    const cutoff = nowMs - this.windowMs;
    const prev = this.buckets.get(key) ?? [];
    const fresh = prev.filter((t) => t > cutoff);
    if (fresh.length >= this.maxRequests) {
      this.buckets.set(key, fresh);
      return false;
    }
    fresh.push(nowMs);
    this.buckets.set(key, fresh);
    return true;
  }

  prune(nowMs = Date.now()): void {
    const cutoff = nowMs - this.windowMs;
    for (const [k, arr] of this.buckets.entries()) {
      const fresh = arr.filter((t) => t > cutoff);
      if (fresh.length === 0) {
        this.buckets.delete(k);
      } else {
        this.buckets.set(k, fresh);
      }
    }
  }
}
