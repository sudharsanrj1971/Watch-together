import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { io as ioClient, type Socket } from 'socket.io-client';
import { DEFAULT_VIDEO_URL } from '../rooms.ts';
import { attachStudySyncBackend } from '../serverCore.ts';

function connectClient(baseUrl: string): Promise<Socket> {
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

function emitMessageAck<T = { ok: boolean; version?: number; position?: number }>(
  socket: Socket,
  msg: Record<string, unknown>
): Promise<T> {
  return new Promise((resolve) => {
    socket.emit('message', msg, (ack: T) => resolve(ack));
  });
}

test('Real-time SEEK sync: Big Buck Bunny default, open participant seeking, 120ms drag throttle, no echo loop, and SYNC_REQUEST', async () => {
  const app = express();
  const server = http.createServer(app);
  const backend = attachStudySyncBackend(app, server, {
    redisUrl: '',
    mongoUri: '',
  });
  await backend.readyPromise;

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const sockets: Socket[] = [];
  try {
    const host = await connectClient(baseUrl);
    sockets.push(host);
    const guestA = await connectClient(baseUrl);
    sockets.push(guestA);
    const guestB = await connectClient(baseUrl);
    sockets.push(guestB);

    // 1. Create room with host-only controlMode and empty videoUrl -> defaults to Big Buck Bunny MP4
    const hostSnapPromise = waitForEvent<{ snapshot: { roomCode: string; selfId: string; state: { videoUrl: string; version: number } } }>(
      host,
      'SYNC_STATE'
    );
    host.emit('message', {
      type: 'join',
      name: 'HostArjun',
      controlMode: 'host-only',
      videoUrl: '',
      videoTitle: 'Movie Night · Big Buck Bunny',
    });
    const hostSnap = (await hostSnapPromise).snapshot;
    assert.equal(hostSnap.state.videoUrl, DEFAULT_VIDEO_URL);
    const roomCode = hostSnap.roomCode;

    // 2. Join two participants
    const gASnapPromise = waitForEvent<{ snapshot: { selfId: string } }>(guestA, 'SYNC_STATE');
    guestA.emit('message', { type: 'join', roomCode, name: 'GuestPriya' });
    await gASnapPromise;

    const gBSnapPromise = waitForEvent<{ snapshot: { selfId: string } }>(guestB, 'SYNC_STATE');
    guestB.emit('message', { type: 'join', roomCode, name: 'GuestRohan' });
    await gBSnapPromise;

    // Track if guestA ever receives its own SEEK echo
    let guestAEchoCount = 0;
    guestA.on('SEEK', () => {
      guestAEchoCount += 1;
    });

    // 3. Non-host GuestA seeks in a host-only room -> MUST succeed & exclude originator
    const hostSeekPromise = waitForEvent<{ position: number; version: number; actorName: string }>(
      host,
      'SEEK'
    );
    const guestBSeekPromise = waitForEvent<{ position: number; version: number }>(guestB, 'SEEK');

    const ack1 = await emitMessageAck(guestA, {
      type: 'seek',
      position: 142.5,
      actionId: 'drag-1',
      version: hostSnap.state.version,
    });
    assert.equal(ack1.ok, true);
    assert.equal(ack1.position, 142.5);
    assert.equal(ack1.version, 2);

    const [hostSeek, guestBSeek] = await Promise.all([hostSeekPromise, guestBSeekPromise]);
    assert.equal(hostSeek.position, 142.5);
    assert.equal(hostSeek.actorName, 'GuestPriya');
    assert.equal(guestBSeek.position, 142.5);
    assert.equal(guestBSeek.version, 2);

    // 4. Rapid ~120ms throttled drag steps + final release seek
    const dragSteps = [160, 185, 210.75];
    for (let i = 0; i < dragSteps.length; i += 1) {
      await new Promise((r) => setTimeout(r, 120));
      const hP = waitForEvent<{ position: number; version: number }>(host, 'SEEK');
      const bP = waitForEvent<{ position: number; version: number }>(guestB, 'SEEK');
      const ack: { ok: boolean; version?: number; position?: number } = await emitMessageAck(guestA, {
        type: 'seek',
        position: dragSteps[i],
        actionId: `drag-${i + 2}`,
        version: (ack1.version ?? 2) + i,
      });
      assert.equal(ack.ok, true);
      const [hRes, bRes] = await Promise.all([hP, bP]);
      assert.equal(hRes.position, dragSteps[i]);
      assert.equal(bRes.position, dragSteps[i]);
    }

    // Confirm originator NEVER received SEEK echo
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(guestAEchoCount, 0);

    // 5. Reconnect / on-demand SYNC_REQUEST returns authoritative state
    const syncRespPromise = waitForEvent<{ state: { anchorPosition: number; version: number } }>(
      guestB,
      'SYNC_RESPONSE'
    );
    guestB.emit('message', { type: 'sync_request' });
    const syncResp = await syncRespPromise;
    assert.equal(syncResp.state.anchorPosition, 210.75);
    assert.equal(syncResp.state.version, 5);
  } finally {
    for (const s of sockets) {
      s.disconnect();
    }
    backend.cleanup();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
