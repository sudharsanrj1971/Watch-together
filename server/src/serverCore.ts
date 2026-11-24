import type http from 'node:http';
import type { Express } from 'express';
import express from 'express';
import { WebSocketServer, type RawData } from 'ws';
import { logEvent } from './logger.js';
import { ClientMessageSchema, createOriginChecker } from './protocol.js';
import { RoomManager } from './rooms.js';

export { createOriginChecker };

const MAX_PAYLOAD_BYTES = 32 * 1024; // 32 KB (supports small compressed note frame thumbnails)
const HEARTBEAT_INTERVAL_MS = 15_000;
const ROOM_SWEEP_INTERVAL_MS = 60_000;

export interface AttachBackendOptions {
  wsPath?: string;
  allowSameHostOrigin?: boolean;
}

export function attachStudySyncBackend(
  app: Express,
  server: http.Server,
  options?: AttachBackendOptions
): {
  rooms: RoomManager;
  wss: WebSocketServer;
  cleanup: () => void;
} {
  const rooms = new RoomManager();
  const isOriginAllowed = createOriginChecker(options?.allowSameHostOrigin ?? true);

  app.use(express.json({ limit: '16kb' }));

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && isOriginAllowed(origin, req.headers)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Disable Nagle's algorithm on every incoming TCP socket for minimum sync latency
  server.on('connection', (socket) => {
    socket.setNoDelay(true);
  });

  const wss = new WebSocketServer({
    server,
    ...(options?.wsPath ? { path: options.wsPath } : {}),
    perMessageDeflate: false,
    maxPayload: MAX_PAYLOAD_BYTES,
    verifyClient: ({ origin, req }, done) => {
      if (!isOriginAllowed(origin, req.headers)) {
        logEvent('warn', 'ws_origin_rejected', {
          origin,
          host: req.headers.host,
          forwardedHost: req.headers['x-forwarded-host'],
        });
        done(false, 403, 'Origin not allowed');
        return;
      }
      done(true);
    },
  });

  wss.on('error', (err) => {
    logEvent('warn', 'wss_server_error', { error: err.message });
  });

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      uptimeSec: Math.round(process.uptime()),
      activeRooms: rooms.getRoomCount(),
      connections: wss.clients.size,
    });
  });

  app.get('/api/rooms/:code/summary', (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) {
      res.status(400).json({ error: 'Invalid room code format.' });
      return;
    }
    const summary = rooms.getRoomSummaryData(code);
    if (!summary) {
      res.status(404).json({ error: 'No summary available for this room yet.' });
      return;
    }
    res.json({ summary });
  });

  wss.on('connection', (ws, req) => {
    req.socket?.setNoDelay?.(true);
    const meta = rooms.initConnection(ws);

    ws.on('pong', () => {
      meta.isAlive = true;
    });

    ws.on('message', (data: RawData, isBinary: boolean) => {
      meta.isAlive = true;

      if (isBinary) {
        ws.send(
          JSON.stringify({
            type: 'error',
            code: 'BINARY_NOT_ALLOWED',
            message: 'Text JSON frames only.',
          })
        );
        return;
      }

      let rawJson: unknown;
      try {
        rawJson = JSON.parse(data.toString('utf8'));
      } catch {
        ws.send(
          JSON.stringify({
            type: 'error',
            code: 'INVALID_JSON',
            message: 'Malformed JSON payload.',
          })
        );
        return;
      }

      const parsed = ClientMessageSchema.safeParse(rawJson);
      if (!parsed.success) {
        ws.send(
          JSON.stringify({
            type: 'error',
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid message payload.',
          })
        );
        return;
      }

      if (parsed.data.type !== 'ping' && !rooms.checkRateLimit(ws)) {
        ws.send(
          JSON.stringify({
            type: 'error',
            code: 'RATE_LIMITED',
            message: 'Too many messages per second.',
          })
        );
        return;
      }

      rooms.handleMessage(ws, parsed.data);
    });

    ws.on('close', () => {
      rooms.handleDisconnect(ws);
    });

    ws.on('error', (err) => {
      logEvent('warn', 'ws_socket_error', { error: err.message });
      rooms.handleDisconnect(ws);
    });
  });

  const heartbeatTimer = setInterval(() => {
    for (const client of wss.clients) {
      const meta = rooms.getMeta(client);
      if (!meta) continue;
      if (!meta.isAlive) {
        rooms.handleDisconnect(client);
        client.terminate();
        continue;
      }
      meta.isAlive = false;
      client.ping();
    }
  }, HEARTBEAT_INTERVAL_MS);

  const sweepTimer = setInterval(() => {
    rooms.sweepExpiredRooms();
  }, ROOM_SWEEP_INTERVAL_MS);

  const cleanup = () => {
    clearInterval(heartbeatTimer);
    clearInterval(sweepTimer);
    for (const client of wss.clients) {
      try {
        client.terminate();
      } catch {
        // ignore
      }
    }
    wss.close();
  };

  return { rooms, wss, cleanup };
}
