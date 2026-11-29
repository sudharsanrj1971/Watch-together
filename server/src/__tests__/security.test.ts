import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { io as ioClient, type Socket } from 'socket.io-client';
import { issueSessionToken, validateProductionAuthConfig, verifySessionToken } from '../auth.js';
import { ClientMessageSchema, createOriginChecker } from '../protocol.js';
import { attachStudySyncBackend } from '../serverCore.js';

function waitForEvent<T = Record<string, unknown>>(socket: Socket, event: string, timeoutMs = 4000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`Timed out waiting for "${event}"`));
    }, timeoutMs);
    const onEvent = (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(event, onEvent);
  });
}

function connectSocket(baseUrl: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = ioClient(baseUrl, {
      path: '/socket.io',
      transports: ['websocket'],
      reconnection: false,
    });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}

test('validateProductionAuthConfig rejects missing or weak AUTH_SECRET when NODE_ENV=production', () => {
  const prevEnv = process.env.NODE_ENV;
  const prevSecret = process.env.AUTH_SECRET;
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.AUTH_SECRET;
    assert.throws(() => validateProductionAuthConfig(), /AUTH_SECRET/);

    process.env.AUTH_SECRET = 'short-secret';
    assert.throws(() => validateProductionAuthConfig(), /AUTH_SECRET/);

    process.env.AUTH_SECRET = 'changeme';
    assert.throws(() => validateProductionAuthConfig(), /AUTH_SECRET/);

    process.env.AUTH_SECRET = 'a'.repeat(32);
    assert.doesNotThrow(() => validateProductionAuthConfig());
  } finally {
    process.env.NODE_ENV = prevEnv;
    if (prevSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = prevSecret;
  }
});

test('Origin checker rejects wildcard chrome-extension://, missing origin in prod, and third-party run.app', () => {
  const prevEnv = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    const check = createOriginChecker(true, {
      allowedExtensionIds: ['aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'],
      appUrl: 'https://watch.example.com',
    });

    assert.equal(check(undefined, { host: 'watch.example.com' }), false);
    assert.equal(check('chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', { host: 'watch.example.com' }), true);
    assert.equal(check('chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', { host: 'watch.example.com' }), false);
    assert.equal(check('https://watch.example.com', { host: '127.0.0.1:3000' }), true);
    assert.equal(check('https://evil.run.app', { host: 'watch.example.com' }), false);
    assert.equal(check('https://evil.aistudio.google.com', { host: 'watch.example.com' }), false);
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});

test('SafeUrlSchema blocks credentials, cloud metadata IPs, and private IPs in production', () => {
  const prevEnv = process.env.NODE_ENV;
  try {
    assert.equal(
      ClientMessageSchema.safeParse({
        type: 'update_video',
        videoUrl: 'https://user:pass@example.com/video.mp4',
        videoId: 'v1',
        videoTitle: 'T',
        durationSec: 10,
      }).success,
      false
    );
    assert.equal(
      ClientMessageSchema.safeParse({
        type: 'update_video',
        videoUrl: 'http://169.254.169.254/latest/meta-data/',
        videoId: 'v1',
        videoTitle: 'T',
        durationSec: 10,
      }).success,
      false
    );

    process.env.NODE_ENV = 'production';
    assert.equal(
      ClientMessageSchema.safeParse({
        type: 'update_video',
        videoUrl: 'http://127.0.0.1:8080/internal.mp4',
        videoId: 'v1',
        videoTitle: 'T',
        durationSec: 10,
      }).success,
      false
    );
    assert.equal(
      ClientMessageSchema.safeParse({
        type: 'update_video',
        videoUrl: 'https://media.w3.org/2010/05/bunny/movie.mp4',
        videoId: 'v1',
        videoTitle: 'T',
        durationSec: 10,
      }).success,
      true
    );
  } finally {
    process.env.NODE_ENV = prevEnv;
  }
});

test('REST endpoints require valid room Bearer membership and production guards block /metrics & ?rebuild=1/?ws=', async () => {
  const prevEnv = process.env.NODE_ENV;
  const prevSecret = process.env.AUTH_SECRET;
  const prevAllowed = process.env.ALLOWED_ORIGINS;
  const prevAllowOriginless = process.env.ALLOW_ORIGINLESS_WS;

  process.env.NODE_ENV = 'production';
  process.env.AUTH_SECRET = 'super-strong-production-secret-key-9876543210';
  process.env.ALLOW_ORIGINLESS_WS = 'true'; // allow Node test client without Origin while still testing Express/RBAC

  const app = express();
  const server = http.createServer(app);
  const backend = attachStudySyncBackend(app, server, { redisUrl: '', mongoUri: '' });
  await backend.readyPromise;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const sockets: Socket[] = [];
  try {
    const host = await connectSocket(baseUrl);
    const guest = await connectSocket(baseUrl);
    const outsider = await connectSocket(baseUrl);
    sockets.push(host, guest, outsider);

    const hostSnapP = waitForEvent<{ snapshot: { roomCode: string; sessionToken: string } }>(host, 'SYNC_STATE');
    host.emit('message', { type: 'join', name: 'SecHost', controlMode: 'host-only' });
    const hostSnap = (await hostSnapP).snapshot;

    const guestSnapP = waitForEvent<{ snapshot: { roomCode: string; sessionToken: string } }>(
      guest,
      'SYNC_STATE'
    );
    guest.emit('message', { type: 'join', roomCode: hostSnap.roomCode, name: 'SecGuest' });
    const guestSnap = (await guestSnapP).snapshot;

    const otherSnapP = waitForEvent<{ snapshot: { roomCode: string; sessionToken: string } }>(
      outsider,
      'SYNC_STATE'
    );
    outsider.emit('message', { type: 'join', name: 'OutsiderHost' });
    const otherSnap = (await otherSnapP).snapshot;

    // 1. /messages & /summary reject unauthenticated and wrong-room callers with 401
    assert.equal((await fetch(`${baseUrl}/api/rooms/${hostSnap.roomCode}/messages`)).status, 401);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/rooms/${hostSnap.roomCode}/messages`, {
          headers: { Authorization: `Bearer ${otherSnap.sessionToken}` },
        })
      ).status,
      401
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/api/rooms/${hostSnap.roomCode}/messages`, {
          headers: { Authorization: `Bearer ${guestSnap.sessionToken}` },
        })
      ).status,
      200
    );

    assert.equal((await fetch(`${baseUrl}/api/rooms/${hostSnap.roomCode}/summary`)).status, 401);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/rooms/${hostSnap.roomCode}/summary`, {
          headers: { Authorization: `Bearer ${guestSnap.sessionToken}` },
        })
      ).status,
      404 // authorized member reaches summary handler (none generated yet -> 404, not 401)
    );

    // 2. Forged/expired tokens are rejected (no raw equality fallback)
    const expired = issueSessionToken({ sub: 'fake', roomCode: hostSnap.roomCode, role: 'host' }, -5);
    assert.equal(verifySessionToken(expired), null);
    assert.equal(
      (
        await fetch(`${baseUrl}/api/rooms/${hostSnap.roomCode}/messages`, {
          headers: { Authorization: `Bearer ${expired}` },
        })
      ).status,
      401
    );

    // 3. Unauthenticated ?rebuild=1 and ?ws= overrides return 403 in production
    assert.equal((await fetch(`${baseUrl}/api/extension/status?rebuild=1`)).status, 403);
    assert.equal(
      (await fetch(`${baseUrl}/api/extension/package.zip?ws=wss://evil.example/ws`)).status,
      403
    );

    // 4. /metrics blocks requests with X-Forwarded-For or without METRICS_TOKEN in production
    assert.equal(
      (
        await fetch(`${baseUrl}/metrics`, {
          headers: { 'x-forwarded-for': '203.0.113.5' },
        })
      ).status,
      403
    );

    // 5. Guest RBAC rejections on poll_create, poll_close, game_action(start), celebration_trigger, party_mode_update, request_summary
    const adminOps = [
      { type: 'poll_create', question: 'Q?', options: ['A', 'B'] },
      { type: 'poll_close' },
      { type: 'game_action', action: 'start', kind: 'movie_trivia' },
      { type: 'celebration_trigger', label: 'Win', emoji: '🔥' },
      { type: 'party_mode_update', category: 'sports' },
      { type: 'request_summary', force: true },
    ];
    for (const op of adminOps) {
      const errP = waitForEvent<{ code: string }>(guest, 'ERROR');
      guest.emit('message', op);
      const err = await errP;
      assert.equal(err.code, 'FORBIDDEN', `Expected FORBIDDEN for participant ${op.type}`);
    }
  } finally {
    for (const s of sockets) s.disconnect();
    backend.cleanup();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    process.env.NODE_ENV = prevEnv;
    if (prevSecret === undefined) delete process.env.AUTH_SECRET;
    else process.env.AUTH_SECRET = prevSecret;
    if (prevAllowed === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = prevAllowed;
    if (prevAllowOriginless === undefined) delete process.env.ALLOW_ORIGINLESS_WS;
    else process.env.ALLOW_ORIGINLESS_WS = prevAllowOriginless;
  }
});

test('HTTP /api/* IP sliding-window rate limiter enforces 429 Too Many Requests', async () => {
  const prevRate = process.env.API_RATE_LIMIT_PER_MIN;
  process.env.API_RATE_LIMIT_PER_MIN = '10';
  const app = express();
  const server = http.createServer(app);
  const backend = attachStudySyncBackend(app, server, { redisUrl: '', mongoUri: '' });
  await backend.readyPromise;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    let seen429 = false;
    for (let i = 0; i < 15; i += 1) {
      const res = await fetch(`${baseUrl}/api/rooms/public`);
      if (res.status === 429) {
        seen429 = true;
        break;
      }
    }
    assert.equal(seen429, true);
  } finally {
    backend.cleanup();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (prevRate === undefined) delete process.env.API_RATE_LIMIT_PER_MIN;
    else process.env.API_RATE_LIMIT_PER_MIN = prevRate;
  }
});
