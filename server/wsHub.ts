import type { Server } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import type { InternalRoom } from '../shared/types.js';
import type { CallerAuth, RoomManager } from './roomManager.js';
import { validateOrigin } from './security.js';

interface ConnectedClient {
  ws: WebSocket;
  roomId: string;
  auth: CallerAuth | null;
  lastPong: number;
}

export class WsHub {
  private readonly wss: WebSocketServer;
  private readonly byRoom = new Map<string, Set<ConnectedClient>>();
  private readonly heartbeat: NodeJS.Timeout;

  constructor(
    server: Server,
    private readonly roomManager: RoomManager
  ) {
    this.wss = new WebSocketServer({
      server,
      path: '/ws',
      maxPayload: 64 * 1024, // control messages only; images go via HTTP PUT/POST
      verifyClient: (info, cb) => {
        const origin = info.req.headers.origin;
        const host = info.req.headers.host;
        const fwdHost = info.req.headers['x-forwarded-host'] as string | undefined;
        if (!validateOrigin(origin, host, fwdHost)) {
          cb(false, 403, 'Invalid origin');
          return;
        }
        cb(true);
      },
    });

    this.wss.on('connection', (ws, req) => {
      const url = new URL(req.url ?? '/ws', `http://${req.headers.host ?? 'localhost'}`);
      const roomId = url.searchParams.get('roomId') ?? '';
      if (!roomId || roomId.length > 48) {
        ws.close(4001, 'Missing roomId');
        return;
      }

      const client: ConnectedClient = {
        ws,
        roomId,
        auth: null,
        lastPong: Date.now(),
      };

      const authTimeout = setTimeout(() => {
        if (!client.auth && ws.readyState === WebSocket.OPEN) {
          ws.close(4002, 'Auth timeout');
        }
      }, 6000);
      authTimeout.unref?.();

      ws.on('pong', () => {
        client.lastPong = Date.now();
      });

      ws.on('message', (data) => {
        void this.handleMessage(client, data.toString('utf8'), authTimeout);
      });

      ws.on('close', () => {
        clearTimeout(authTimeout);
        this.removeClient(client);
      });

      ws.on('error', () => {
        clearTimeout(authTimeout);
        this.removeClient(client);
      });
    });

    this.heartbeat = setInterval(() => {
      const now = Date.now();
      for (const set of this.byRoom.values()) {
        for (const c of set) {
          if (now - c.lastPong > 45_000) {
            c.ws.terminate();
            continue;
          }
          if (c.ws.readyState === WebSocket.OPEN) {
            c.ws.ping();
          }
        }
      }
    }, 20_000);
    this.heartbeat.unref?.();

    this.roomManager.addListener({
      onRoomUpdated: (room) => this.broadcastRoom(room),
      onSeatKicked: (rId, seatId) => this.disconnectSeat(rId, seatId),
      onRoomClosed: (rId) => this.disconnectRoom(rId),
    });
  }

  private async handleMessage(
    client: ConnectedClient,
    raw: string,
    authTimeout: NodeJS.Timeout
  ): Promise<void> {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.type === 'ping') {
      client.lastPong = Date.now();
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(JSON.stringify({ type: 'pong', serverNow: Date.now() }));
      }
      return;
    }

    if (msg.type === 'auth') {
      const token = typeof msg.token === 'string' ? msg.token : '';
      try {
        const { room, auth } = await this.roomManager.resolveAuth(client.roomId, token);
        clearTimeout(authTimeout);
        client.auth = auth;
        let set = this.byRoom.get(client.roomId);
        if (!set) {
          set = new Set();
          this.byRoom.set(client.roomId, set);
        }
        set.add(client);
        if (auth.role === 'player') {
          await this.roomManager.setSeatConnected(room.roomId, auth.seatId, true);
        }
        const snapshot = await this.roomManager.getSnapshotForAuth(room, auth);
        if (client.ws.readyState === WebSocket.OPEN) {
          client.ws.send(JSON.stringify({ type: 'snapshot', snapshot }));
        }
      } catch {
        clearTimeout(authTimeout);
        client.ws.close(4003, 'Unauthorized');
      }
    }
  }

  private removeClient(client: ConnectedClient): void {
    const set = this.byRoom.get(client.roomId);
    if (set) {
      set.delete(client);
      if (set.size === 0) this.byRoom.delete(client.roomId);
    }
    if (client.auth?.role === 'player') {
      const seatId = client.auth.seatId;
      const stillConnected = [...(this.byRoom.get(client.roomId) ?? [])].some(
        (other) => other.auth?.role === 'player' && other.auth.seatId === seatId
      );
      if (!stillConnected) {
        void this.roomManager.setSeatConnected(client.roomId, seatId, false);
      }
    }
  }

  private broadcastRoom(room: InternalRoom): void {
    const set = this.byRoom.get(room.roomId);
    if (!set || set.size === 0) return;

    for (const client of set) {
      if (!client.auth || client.ws.readyState !== WebSocket.OPEN) continue;
      if (client.auth.role === 'player') {
        const playerSeat = room.seats.find((s) => s.seatId === (client.auth as { seatId: string }).seatId);
        if (!playerSeat || playerSeat.kicked || playerSeat.left) {
          client.ws.close(4003, 'Seat revoked');
          continue;
        }
        const snapshot = this.roomManager.buildPlayerSnapshot(room, playerSeat);
        client.ws.send(JSON.stringify({ type: 'snapshot', snapshot }));
      } else {
        const snapshot = this.roomManager.buildTvSnapshot(room, client.auth.role);
        client.ws.send(JSON.stringify({ type: 'snapshot', snapshot }));
      }
    }
  }

  private disconnectSeat(roomId: string, seatId: string): void {
    const set = this.byRoom.get(roomId);
    if (!set) return;
    for (const client of [...set]) {
      if (client.auth?.role === 'player' && client.auth.seatId === seatId) {
        client.ws.close(4003, 'Seat kicked or left');
        set.delete(client);
      }
    }
  }

  private disconnectRoom(roomId: string): void {
    const set = this.byRoom.get(roomId);
    if (!set) return;
    for (const client of [...set]) {
      client.ws.send(JSON.stringify({ type: 'closed' }));
      client.ws.close(4004, 'Room closed');
    }
    this.byRoom.delete(roomId);
  }

  getConnectionCount(): number {
    let total = 0;
    for (const s of this.byRoom.values()) total += s.size;
    return total;
  }

  shutdown(): void {
    clearInterval(this.heartbeat);
    this.wss.close();
  }
}
