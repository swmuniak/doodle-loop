import express, { type NextFunction, type Request, type Response } from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import QRCode from 'qrcode';
import { z } from 'zod';
import { APP_VERSION, MAX_NICKNAME_LENGTH } from '../shared/constants.js';
import type { PersistenceStore } from './persistence/store.js';
import type { GeminiBots } from './geminiBots.js';
import { RoomError, RoomManager } from './roomManager.js';
import {
  extractBearerToken,
  getClientIp,
  SlidingWindowRateLimiter,
  validateOrigin,
} from './security.js';
import { WsHub } from './wsHub.js';
import { getQuickDrawEngineHealth, warmupQuickDrawEngine } from './quickdrawEngine.js';

const JoinSchema = z.object({
  nickname: z.string().min(1).max(MAX_NICKNAME_LENGTH),
  avatarId: z.string().min(1).max(20),
});

const DraftSchema = z.object({
  roundId: z.string().min(1).max(64),
  step: z.number().int().min(0).max(32),
  type: z.enum(['draw', 'guess']),
  draftRevision: z.number().int().min(0).optional(),
  text: z.string().max(200).optional(),
  ops: z.unknown().optional(),
  imageBase64: z.string().max(1_500_000).optional(),
  imageMime: z.string().max(40).optional(),
});

export interface AppServer {
  app: express.Express;
  server: http.Server;
  roomManager: RoomManager;
  wsHub: WsHub;
  close: () => Promise<void>;
}

export function createAppServer(options: {
  store: PersistenceStore;
  clientDistDir?: string;
  rateLimitScale?: number;
  geminiBots?: GeminiBots; // test injection; never accepted from an HTTP request
}): AppServer {
  const { store, rateLimitScale = 1 } = options;
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  warmupQuickDrawEngine();
  const roomManager = new RoomManager(store, Math.random, options.geminiBots);

  const createLimiter = new SlidingWindowRateLimiter(Math.round(15 * rateLimitScale), 60_000);
  const joinLimiter = new SlidingWindowRateLimiter(Math.round(30 * rateLimitScale), 60_000);
  const draftLimiter = new SlidingWindowRateLimiter(Math.round(90 * rateLimitScale), 60_000);
  const actionLimiter = new SlidingWindowRateLimiter(Math.round(60 * rateLimitScale), 60_000);

  // Security headers
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader(
      'Content-Security-Policy',
      [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' https://fonts.gstatic.com data:",
        "img-src 'self' blob: data:",
        "connect-src 'self' ws: wss:",
        "object-src 'none'",
        "base-uri 'self'",
        "frame-ancestors 'self'",
      ].join('; ')
    );
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
      const fwdHost = req.headers['x-forwarded-host'] as string | undefined;
      if (!validateOrigin(req.headers.origin, req.headers.host, fwdHost)) {
        res.status(403).json({ error: 'INVALID_ORIGIN', message: 'Request origin rejected.' });
        return;
      }
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    const meta = (
      store as { getHealthMeta?: () => { degraded: boolean; reason: string | null } }
    ).getHealthMeta?.();
    const qd = getQuickDrawEngineHealth();
    res.json({
      ok: true,
      version: APP_VERSION,
      store: store.kind,
      firestoreDegraded: Boolean(meta?.degraded),
      quickdrawReady: qd.modelLoaded && qd.bankCategories >= 345,
      quickdrawBankCategories: qd.bankCategories,
      quickdrawBankSketches: qd.bankSketches,
      quickdrawRecognitionMode: qd.recognitionMode,
      clipEnabled: qd.clipEnabled,
      clipReady: qd.clipReady,
      clipUnavailable: qd.clipUnavailable,
      geminiEnabled: roomManager.geminiEnabled,
      geminiGuessingEnabled: roomManager.geminiGuessingEnabled,
      geminiDrawingEnabled: roomManager.geminiDrawingEnabled,
      serverNow: Date.now(),
    });
  });

  app.get('/api/qr', async (req, res) => {
    const text = String(req.query.text ?? '').slice(0, 200);
    if (!text) {
      res.status(400).json({ error: 'MISSING_TEXT', message: 'Missing text parameter.' });
      return;
    }
    // Restrict QR payload strictly to http/https URLs
    try {
      const u = new URL(text);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('bad proto');
    } catch {
      res.status(400).json({ error: 'INVALID_URL', message: 'QR target must be a valid URL.' });
      return;
    }
    try {
      const svg = await QRCode.toString(text, {
        type: 'svg',
        margin: 1,
        width: 280,
        color: { dark: '#17283A', light: '#FFF8E8' },
      });
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.send(svg);
    } catch {
      res.status(500).json({ error: 'QR_FAILED', message: 'Could not render QR code.' });
    }
  });

  const smallJson = express.json({ limit: '64kb' });
  const largeJson = express.json({ limit: '2mb' });

  app.post('/api/rooms', smallJson, async (req, res, next) => {
    try {
      const ip = getClientIp(req);
      if (!createLimiter.allow(ip)) {
        throw new RoomError(429, 'RATE_LIMITED', 'Too many rooms created recently. Please wait a moment.');
      }
      const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() ?? req.protocol;
      const fwdHost = (req.headers['x-forwarded-host'] as string)?.split(',')[0]?.trim();
      const host = fwdHost || req.headers.host || 'localhost:8080';
      const baseUrl = `${proto}://${host}`;
      const result = await roomManager.createRoom(baseUrl);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/rooms/by-code/:code', async (req, res, next) => {
    try {
      const ip = getClientIp(req);
      if (!joinLimiter.allow(ip)) {
        throw new RoomError(429, 'RATE_LIMITED', 'Too many lookups. Please slow down.');
      }
      const info = await roomManager.lookupByCode(req.params.code);
      res.json(info);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/rooms/:code/join', smallJson, async (req, res, next) => {
    try {
      const ip = getClientIp(req);
      if (!joinLimiter.allow(ip)) {
        throw new RoomError(429, 'RATE_LIMITED', 'Too many join attempts. Please slow down.');
      }
      const parsed = JoinSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new RoomError(400, 'INVALID_INPUT', 'Enter a nickname (1–20 characters) and pick an avatar.');
      }
      const result = await roomManager.joinRoom(req.params.code, parsed.data.nickname, parsed.data.avatarId);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/rooms/:code/reclaim-request', smallJson, async (req, res, next) => {
    try {
      const ip = getClientIp(req);
      if (!joinLimiter.allow(ip)) {
        throw new RoomError(429, 'RATE_LIMITED', 'Too many requests. Please slow down.');
      }
      const seatId = String((req.body as { seatId?: unknown })?.seatId ?? '');
      if (!seatId || seatId.length > 48) {
        throw new RoomError(400, 'INVALID_INPUT', 'Missing player seat.');
      }
      const result = await roomManager.requestSeatReclaim(req.params.code, seatId);
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/rooms/:roomId/reclaim-status/:requestId', async (req, res, next) => {
    try {
      const result = await roomManager.pollReclaimStatus(req.params.roomId, req.params.requestId);
      res.setHeader('Cache-Control', 'private, no-store');
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/rooms/:roomId/rejoin', smallJson, async (req, res, next) => {
    try {
      const token = extractBearerToken(req);
      if (!token) throw new RoomError(401, 'UNAUTHORIZED', 'Missing session token.');
      const result = await roomManager.rejoin(req.params.roomId, token);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/rooms/:roomId/draft', async (req, res, next) => {
    try {
      const token = extractBearerToken(req);
      if (!token) throw new RoomError(401, 'UNAUTHORIZED', 'Missing session token.');
      const draft = await roomManager.getOwnDraft(req.params.roomId, token);
      res.setHeader('Cache-Control', 'private, no-store');
      res.json({ draft });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/rooms/:roomId/draft', largeJson, async (req, res, next) => {
    try {
      const token = extractBearerToken(req);
      if (!token) throw new RoomError(401, 'UNAUTHORIZED', 'Missing session token.');
      if (!draftLimiter.allow(`${req.params.roomId}:${token.slice(0, 8)}`)) {
        throw new RoomError(429, 'RATE_LIMITED', 'Autosaving too quickly.');
      }
      const parsed = DraftSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new RoomError(400, 'INVALID_DRAFT', 'Draft payload is invalid or too large.');
      }
      const result = await roomManager.saveDraft(req.params.roomId, token, parsed.data);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/rooms/:roomId/actions', largeJson, async (req, res, next) => {
    try {
      const token = extractBearerToken(req);
      if (!token) throw new RoomError(401, 'UNAUTHORIZED', 'Missing session token.');
      if (!actionLimiter.allow(`${req.params.roomId}:${token.slice(0, 8)}`)) {
        throw new RoomError(429, 'RATE_LIMITED', 'Too many actions. Please slow down.');
      }
      if (!req.body || typeof req.body !== 'object') {
        throw new RoomError(400, 'INVALID_ACTION', 'Missing action body.');
      }
      const result = await roomManager.performAction(req.params.roomId, token, req.body);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/rooms/:roomId/assets/:assetId', async (req, res, next) => {
    try {
      const token = extractBearerToken(req);
      if (!token) throw new RoomError(401, 'UNAUTHORIZED', 'Missing session token.');
      const asset = await roomManager.getAuthorizedAsset(
        req.params.roomId,
        token,
        req.params.assetId
      );
      res.setHeader('Content-Type', asset.meta.mime);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(asset.bytes);
    } catch (err) {
      next(err);
    }
  });

  // Static client bundle + SPA fallback
  const clientDistDir = options.clientDistDir ?? path.resolve(process.cwd(), 'dist/client');
  if (fs.existsSync(clientDistDir)) {
    app.use(express.static(clientDistDir, { maxAge: '1h', index: false }));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path === '/ws') {
        next();
        return;
      }
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  // Error handler (never log user content or secrets)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof RoomError) {
      res.status(err.status).json({ error: err.code, message: err.message });
      return;
    }
    const status = (err as { status?: number })?.status;
    if (status === 413) {
      res.status(413).json({ error: 'TOO_LARGE', message: 'Request payload exceeds the 1 MB drawing limit.' });
      return;
    }
    console.error(
      'Server error:',
      err instanceof Error ? `${err.name}: ${err.message.slice(0, 200)}` : 'unknown'
    );
    res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Something went wrong. Please retry.' });
  });

  const server = http.createServer(app);
  const wsHub = new WsHub(server, roomManager);

  const close = async () => {
    roomManager.shutdown();
    wsHub.shutdown();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  };

  return { app, server, roomManager, wsHub, close };
}
