import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import type { Express, Request } from 'express';
import express from 'express';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { WebSocketServer, type RawData, type WebSocket } from 'ws';
import { issueInviteToken } from './auth.js';
import {
  buildExtensionDist,
  getChromeWebStoreConfigStatus,
  normalizeExtensionWsUrl,
  packageExtensionZip,
  resolveExtensionDirs,
  validateExtensionBundle,
} from './extensionPublisher.js';
import { logEvent } from './logger.js';
import { MetricsCollector } from './metrics.js';
import { ClientMessageSchema, createOriginChecker } from './protocol.js';
import { RoomManager, type ClientTransport } from './rooms.js';
import { createLiveKitVoiceToken, getVoiceRoutingPolicy } from './sfu.js';
import { MongoPersistenceStore } from './store/mongoStore.js';
import { RedisCoordinator } from './store/redisStore.js';

export { createOriginChecker };

const MAX_PAYLOAD_BYTES = 32 * 1024; // 32 KB
const HEARTBEAT_INTERVAL_MS = 15_000;
const ROOM_SWEEP_INTERVAL_MS = 60_000;
const STORE_PING_INTERVAL_MS = 15_000;

export interface AttachBackendOptions {
  wsPath?: string;
  socketIoPath?: string;
  allowSameHostOrigin?: boolean;
  redisUrl?: string;
  mongoUri?: string;
}

const CANONICAL_TO_PROTOCOL_TYPE: Record<string, string> = {
  PLAY: 'play',
  PAUSE: 'pause',
  SEEK: 'seek',
  SPEED_CHANGE: 'rate',
  CHAT_MESSAGE: 'chat',
  EMOJI_REACTION: 'chat_react',
  PLAYER_REACT: 'player_react',
  TYPING_STATUS: 'typing_status',
  VOICE_STATE: 'voice_state',
  RTC_SIGNAL: 'rtc_signal',
  JOIN: 'join',
  LEAVE: 'leave',
  PING: 'ping',
  SYNC_REQUEST: 'sync_request',
};

export function attachStudySyncBackend(
  app: Express,
  server: http.Server,
  options?: AttachBackendOptions
): {
  rooms: RoomManager;
  io: SocketIOServer;
  wss: WebSocketServer;
  metrics: MetricsCollector;
  readyPromise: Promise<void>;
  cleanup: () => void;
} {
  const redis = new RedisCoordinator();
  const mongo = new MongoPersistenceStore();
  const metrics = new MetricsCollector();
  const rooms = new RoomManager({ redis, mongo, metrics });
  const isOriginAllowed = createOriginChecker(options?.allowSameHostOrigin ?? true);

  app.use(express.json({ limit: '16kb' }));

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && isOriginAllowed(origin, req.headers)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Disable Nagle's algorithm on incoming TCP sockets for minimum sync latency
  server.on('connection', (socket) => {
    socket.setNoDelay(true);
  });

  // --------------------------------------------------------------------------
  // Socket.IO Server (/socket.io) with Redis Adapter + Room Routing
  // --------------------------------------------------------------------------
  const io = new SocketIOServer(server, {
    path: options?.socketIoPath ?? '/socket.io',
    perMessageDeflate: false,
    maxHttpBufferSize: MAX_PAYLOAD_BYTES,
    pingInterval: 15_000,
    pingTimeout: 20_000,
    transports: ['websocket', 'polling'],
    cors: {
      origin: true,
      credentials: true,
    },
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      if (!isOriginAllowed(origin, req.headers)) {
        logEvent('warn', 'socketio_origin_rejected', {
          origin,
          host: req.headers.host,
        });
        callback('Origin not allowed', false);
        return;
      }
      callback(null, true);
    },
  });

  rooms.setSocketIoEmitter({
    emitToRoom: (roomCode, event, payload, excludeSocketId) => {
      if (excludeSocketId) {
        io.to(roomCode).except(excludeSocketId).emit(event, payload);
      } else {
        io.to(roomCode).emit(event, payload);
      }
    },
  });

  const readyPromise = Promise.all([
    redis.init(options?.redisUrl),
    mongo.init(options?.mongoUri),
  ]).then(([redisMode]) => {
    if (redisMode === 'redis') {
      const adapter = redis.createSocketIoAdapter();
      if (adapter) {
        io.adapter(adapter);
        logEvent('info', 'socketio_redis_adapter_attached');
      }
    }
  });

  io.on('connection', (socket: Socket) => {
    socket.conn?.transport?.on?.('drain', () => {});
    const transport: ClientTransport = {
      id: socket.id,
      kind: 'socketio',
      isOpen: () => socket.connected,
      send: (canonicalEvent, _legacyType, payload) => {
        if (socket.connected) {
          socket.emit(canonicalEvent, payload);
        }
      },
      joinChannel: (channel) => {
        void socket.join(channel);
      },
      leaveChannel: (channel) => {
        void socket.leave(channel);
      },
      close: (reason) => {
        try {
          if (reason) socket.emit('ERROR', { code: 'DISCONNECTED', message: reason });
          socket.disconnect(true);
        } catch {
          // ignore
        }
      },
    };

    rooms.initConnection(transport);

    const handleInbound = async (
      rawPayload: unknown,
      ack?: (res: {
        ok: boolean;
        code?: string;
        error?: string;
        version?: number;
        position?: number;
        anchorServerTime?: number;
        paused?: boolean;
      }) => void
    ) => {
      const parsed = ClientMessageSchema.safeParse(rawPayload);
      if (!parsed.success) {
        metrics.recordError();
        const errMsg = parsed.error.issues[0]?.message ?? 'Invalid message payload.';
        transport.send('ERROR', 'error', { code: 'VALIDATION_ERROR', message: errMsg });
        ack?.({ ok: false, code: 'VALIDATION_ERROR', error: errMsg });
        return;
      }

      if (parsed.data.type !== 'ping' && parsed.data.type !== 'sync_telemetry') {
        const allowed = await rooms.checkRateLimit(transport);
        if (!allowed) {
          metrics.recordError();
          transport.send('ERROR', 'error', {
            code: 'RATE_LIMITED',
            message: 'Too many messages per second.',
          });
          ack?.({ ok: false, code: 'RATE_LIMITED', error: 'Too many messages per second.' });
          return;
        }
      }

      const ackData = await rooms.handleMessage(transport, parsed.data);
      ack?.({ ok: true, ...(ackData ?? {}) });
    };

    socket.onAny((eventName: string, payload: unknown, ack?: unknown) => {
      const ackFn = typeof ack === 'function' ? (ack as (res: { ok: boolean; code?: string; error?: string }) => void) : undefined;
      if (eventName === 'message') {
        void handleInbound(payload, ackFn);
        return;
      }
      const mappedType = CANONICAL_TO_PROTOCOL_TYPE[eventName] ?? eventName;
      if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
        const obj = payload as Record<string, unknown>;
        const normalized = obj.type ? obj : { ...obj, type: mappedType };
        void handleInbound(normalized, ackFn);
      } else if (mappedType === 'leave') {
        void handleInbound({ type: 'leave' }, ackFn);
      }
    });

    socket.on('disconnect', () => {
      void rooms.handleDisconnect(transport);
    });

    socket.on('error', (err) => {
      metrics.recordError();
      logEvent('warn', 'socketio_socket_error', { error: err.message });
      void rooms.handleDisconnect(transport);
    });
  });

  // --------------------------------------------------------------------------
  // Legacy / Extension Raw WebSocket Compatibility Bridge (/ws)
  // --------------------------------------------------------------------------
  const wsPath = options?.wsPath ?? '/ws';
  const wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: MAX_PAYLOAD_BYTES,
  });

  const onServerUpgrade = (
    req: http.IncomingMessage,
    socket: import('node:stream').Duplex,
    head: Buffer
  ) => {
    const pathname = (req.url ?? '/').split('?')[0] ?? '/';
    if (pathname !== wsPath) {
      return;
    }
    const origin = req.headers.origin;
    if (!isOriginAllowed(origin, req.headers)) {
      logEvent('warn', 'ws_origin_rejected', {
        origin,
        host: req.headers.host,
        forwardedHost: req.headers['x-forwarded-host'],
      });
      socket.write('HTTP/1.1 403 Origin not allowed\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  };
  server.on('upgrade', onServerUpgrade);

  wss.on('error', (err) => {
    logEvent('warn', 'wss_server_error', { error: err.message });
  });

  const wsTransportMap = new WeakMap<WebSocket, ClientTransport>();

  wss.on('connection', (ws, req) => {
    req.socket?.setNoDelay?.(true);
    const transport: ClientTransport = {
      id: `ws-${Math.random().toString(36).slice(2, 10)}`,
      kind: 'ws',
      isOpen: () => ws.readyState === 1,
      send: (_canonicalEvent, legacyType, payload) => {
        if (ws.readyState === 1) {
          ws.send(JSON.stringify({ type: legacyType, ...payload }));
        }
      },
      joinChannel: () => {},
      leaveChannel: () => {},
      close: (reason) => {
        try {
          if (ws.readyState === 1) ws.close(1000, reason || 'Closed');
        } catch {
          // ignore
        }
      },
    };
    wsTransportMap.set(ws, transport);
    const meta = rooms.initConnection(transport);

    ws.on('pong', () => {
      meta.isAlive = true;
    });

    ws.on('message', async (data: RawData, isBinary: boolean) => {
      meta.isAlive = true;

      if (isBinary) {
        metrics.recordError();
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
        metrics.recordError();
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
        metrics.recordError();
        ws.send(
          JSON.stringify({
            type: 'error',
            code: 'VALIDATION_ERROR',
            message: parsed.error.issues[0]?.message ?? 'Invalid message payload.',
          })
        );
        return;
      }

      if (parsed.data.type !== 'ping' && parsed.data.type !== 'sync_telemetry') {
        const allowed = await rooms.checkRateLimit(transport);
        if (!allowed) {
          metrics.recordError();
          ws.send(
            JSON.stringify({
              type: 'error',
              code: 'RATE_LIMITED',
              message: 'Too many messages per second.',
            })
          );
          return;
        }
      }

      await rooms.handleMessage(transport, parsed.data);
    });

    ws.on('close', () => {
      void rooms.handleDisconnect(transport);
    });

    ws.on('error', (err) => {
      metrics.recordError();
      logEvent('warn', 'ws_socket_error', { error: err.message });
      void rooms.handleDisconnect(transport);
    });
  });

  // --------------------------------------------------------------------------
  // Health, Readiness, Observability Metrics & REST APIs
  // --------------------------------------------------------------------------
  app.get('/health', (_req, res) => {
    const stats = rooms.getRoomStats();
    res.json({
      status: 'ok',
      uptimeSec: Math.round(process.uptime()),
      activeRooms: stats.activeRooms,
      participants: stats.totalParticipants,
      connections: io.engine.clientsCount + wss.clients.size,
      datastores: {
        redis: redis.getMode(),
        mongodb: mongo.getMode(),
        sfu: getVoiceRoutingPolicy().mode,
      },
    });
  });

  app.get('/ready', async (_req, res) => {
    await readyPromise;
    res.json({
      ready: true,
      redis: redis.getMode(),
      mongodb: mongo.getMode(),
      sfu: getVoiceRoutingPolicy().mode,
    });
  });

  app.get('/metrics', (_req, res) => {
    const stats = rooms.getRoomStats();
    const snap = metrics.snapshot({
      activeRooms: stats.activeRooms,
      totalParticipants: stats.totalParticipants,
      totalWaiting: stats.totalWaiting,
      maxRoomOccupancy: stats.maxRoomOccupancy,
      socketIoConnections: io.engine.clientsCount,
      rawWsConnections: wss.clients.size,
      redisMode: redis.getMode(),
      redisLatencyMs: redis.getLatencyMs(),
      mongoMode: mongo.getMode(),
      mongoLatencyMs: mongo.getLatencyMs(),
      sfuMode: getVoiceRoutingPolicy().mode,
    });
    if (_req.query.format === 'prometheus') {
      res.setHeader('Content-Type', 'text/plain; version=0.0.4');
      res.send(metrics.toPrometheus(snap));
      return;
    }
    res.json(snap);
  });

  app.get('/api/rooms/public', (_req, res) => {
    res.json({ rooms: rooms.getPublicRooms() });
  });

  app.get('/api/rooms/:code/messages', async (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) {
      res.status(400).json({ error: 'Invalid room code format.' });
      return;
    }
    const beforeRaw = req.query.before ? Number(req.query.before) : undefined;
    const limitRaw = req.query.limit ? Number(req.query.limit) : 50;
    const beforeTs = typeof beforeRaw === 'number' && Number.isFinite(beforeRaw) ? beforeRaw : undefined;
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(100, limitRaw)) : 50;
    const page = await rooms.getPaginatedMessages(code, beforeTs, limit);
    res.json(page);
  });

  app.post('/api/rooms/:code/invite', (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) {
      res.status(400).json({ error: 'Invalid room code format.' });
      return;
    }
    const authHeader = req.headers.authorization;
    const token =
      (authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '') ||
      String((req.body as { sessionToken?: string })?.sessionToken ?? '');
    const member = token ? rooms.getMemberSession(code, token) : null;
    if (!member) {
      res.status(401).json({ error: 'Valid room session required to mint invite links.' });
      return;
    }
    const inviteToken = issueInviteToken(code, member.id);
    res.json({ inviteToken, roomCode: code });
  });

  app.post('/api/rooms/:code/voice-token', async (req, res) => {
    const code = String(req.params.code || '').toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(code)) {
      res.status(400).json({ error: 'Invalid room code format.' });
      return;
    }
    const authHeader = req.headers.authorization;
    const token =
      (authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '') ||
      String((req.body as { sessionToken?: string })?.sessionToken ?? '');
    const member = token ? rooms.getMemberSession(code, token) : null;
    if (!member) {
      res.status(401).json({ error: 'Valid room session required for voice token.' });
      return;
    }
    const voiceConfig = await createLiveKitVoiceToken({
      roomCode: code,
      participantId: member.id,
      participantName: member.name,
      canPublish: !member.muted,
    });
    res.json(voiceConfig);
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

  let pendingExtensionBuild: Promise<void> | null = null;

  function resolveRequestExtensionWsUrl(req: Request): string {
    const explicit = typeof req.query.ws === 'string' ? req.query.ws.trim() : '';
    if (explicit) {
      return normalizeExtensionWsUrl(explicit);
    }
    const forwardedProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost:3000')
      .split(',')[0]
      .trim();
    const wsProto = forwardedProto === 'https' ? 'wss' : 'ws';
    return normalizeExtensionWsUrl(`${wsProto}://${host}/ws`);
  }

  async function ensureBuiltExtension(rebuild = false, defaultServerUrl?: string) {
    const dirs = resolveExtensionDirs();
    const manifestExists = fs.existsSync(path.join(dirs.distDir, 'manifest.json'));
    if (rebuild || !manifestExists) {
      if (!pendingExtensionBuild) {
        pendingExtensionBuild = buildExtensionDist({ defaultServerUrl })
          .then(() => undefined)
          .finally(() => {
            pendingExtensionBuild = null;
          });
      }
      await pendingExtensionBuild;
    }
    return validateExtensionBundle(dirs.distDir);
  }

  app.get('/api/extension/status', async (req, res) => {
    try {
      const rebuild = req.query.rebuild === '1' || req.query.rebuild === 'true';
      const defaultWsUrl = resolveRequestExtensionWsUrl(req);
      const validation = await ensureBuiltExtension(rebuild, defaultWsUrl);
      const cws = getChromeWebStoreConfigStatus();
      res.json({
        manifest: validation.manifest,
        validation: {
          valid: validation.valid,
          errors: validation.errors,
          warnings: validation.warnings,
          fileCount: validation.files.length,
          totalBytes: validation.totalBytes,
          files: validation.files,
        },
        defaultWsUrl,
        downloadUrl: '/api/extension/package.zip',
        privacyPolicyUrl: '/api/extension/privacy',
        cwsConfigured: cws.configured,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to inspect extension bundle.',
      });
    }
  });

  app.get('/api/extension/package.zip', async (req, res) => {
    try {
      const rebuild = req.query.rebuild === '1' || req.query.rebuild === 'true';
      const defaultServerUrl = resolveRequestExtensionWsUrl(req);
      await ensureBuiltExtension(rebuild, defaultServerUrl);
      const artifact = await packageExtensionZip({
        defaultServerUrl,
        rebuild: false,
        writeToDisk: false,
      });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${artifact.fileName}"`);
      res.setHeader('X-Content-SHA256', artifact.sha256);
      res.setHeader('Cache-Control', 'no-store');
      res.send(artifact.zipBuffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to package Chrome extension.',
      });
    }
  });

  app.get('/api/extension/privacy', (_req, res) => {
    const { rootDir } = resolveExtensionDirs();
    const privacyPath = path.join(rootDir, 'PRIVACY.md');
    if (!fs.existsSync(privacyPath)) {
      res.status(404).type('text/plain').send('Privacy policy not found.');
      return;
    }
    res.type('text/markdown; charset=utf-8').send(fs.readFileSync(privacyPath, 'utf8'));
  });

  const heartbeatTimer = setInterval(() => {
    for (const client of wss.clients) {
      const transport = wsTransportMap.get(client);
      if (!transport) continue;
      const meta = rooms.getMeta(transport);
      if (!meta) continue;
      if (!meta.isAlive) {
        void rooms.handleDisconnect(transport);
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

  const storePingTimer = setInterval(() => {
    void redis.refreshPing();
    void mongo.refreshPing();
  }, STORE_PING_INTERVAL_MS);

  const cleanup = () => {
    server.off('upgrade', onServerUpgrade);
    clearInterval(heartbeatTimer);
    clearInterval(sweepTimer);
    clearInterval(storePingTimer);
    void io.close();
    for (const client of wss.clients) {
      try {
        client.terminate();
      } catch {
        // ignore
      }
    }
    wss.close();
    void redis.close();
    void mongo.close();
  };

  return { rooms, io, wss, metrics, readyPromise, cleanup };
}
