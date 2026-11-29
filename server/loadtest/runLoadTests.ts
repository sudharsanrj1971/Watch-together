import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { io as ioClient, type Socket } from 'socket.io-client';
import { attachStudySyncBackend } from '../src/serverCore.js';

interface LatencyStats {
  samples: number;
  minMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  meanMs: number;
}

function summarizeLatencies(values: number[]): LatencyStats {
  if (values.length === 0) {
    return { samples: 0, minMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0, meanMs: 0 };
  }
  const sorted = [...values].sort((a, b) => a - b);
  const pct = (p: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    samples: sorted.length,
    minMs: Number((sorted[0] ?? 0).toFixed(2)),
    p50Ms: Number(pct(0.5).toFixed(2)),
    p95Ms: Number(pct(0.95).toFixed(2)),
    p99Ms: Number(pct(0.99).toFixed(2)),
    maxMs: Number((sorted[sorted.length - 1] ?? 0).toFixed(2)),
    meanMs: Number((sum / sorted.length).toFixed(2)),
  };
}

function connectSocket(baseUrl: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = ioClient(baseUrl, {
      path: '/socket.io',
      transports: ['websocket'],
      reconnection: false,
      timeout: 8000,
    });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}

function waitForEvent<T = Record<string, unknown>>(socket: Socket, event: string, timeoutMs = 8000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`Timed out waiting for event "${event}" after ${timeoutMs}ms`));
    }, timeoutMs);
    const onEvent = (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(event, onEvent);
  });
}

function emitWithAck<T = { ok: boolean; version?: number; position?: number; code?: string }>(
  socket: Socket,
  msg: Record<string, unknown>
): Promise<T> {
  return new Promise((resolve) => {
    socket.emit('message', msg, (ack: T) => resolve(ack));
  });
}

async function startEphemeralServer(redisUrl = '') {
  const app = express();
  const server = http.createServer(app);
  const backend = attachStudySyncBackend(app, server, {
    redisUrl,
    mongoUri: '',
  });
  await backend.readyPromise;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  const close = async () => {
    backend.cleanup();
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };
  return { baseUrl, backend, server, close };
}

interface JoinedClient {
  socket: Socket;
  selfId: string;
  sessionToken: string;
  roomCode: string;
}

async function joinClientsBatched(
  baseUrl: string,
  roomCode: string,
  count: number,
  namePrefix: string,
  batchSize = 20
): Promise<{ clients: JoinedClient[]; joinLatenciesMs: number[] }> {
  const clients: JoinedClient[] = [];
  const joinLatenciesMs: number[] = [];

  for (let offset = 0; offset < count; offset += batchSize) {
    const chunk = Math.min(batchSize, count - offset);
    const results = await Promise.all(
      Array.from({ length: chunk }, async (_, idx) => {
        const num = offset + idx;
        const t0 = performance.now();
        const socket = await connectSocket(baseUrl);
        const snapPromise = waitForEvent<{
          snapshot: { roomCode: string; selfId: string; sessionToken: string };
        }>(socket, 'SYNC_STATE');
        socket.emit('message', {
          type: 'join',
          roomCode,
          name: `${namePrefix}-${num}`,
        });
        const { snapshot } = await snapPromise;
        joinLatenciesMs.push(performance.now() - t0);
        return {
          socket,
          selfId: snapshot.selfId,
          sessionToken: snapshot.sessionToken,
          roomCode: snapshot.roomCode,
        };
      })
    );
    clients.push(...results);
  }

  return { clients, joinLatenciesMs };
}

async function measureBroadcast(
  sender: Socket,
  recipients: Socket[],
  listenEvent: string,
  payload: Record<string, unknown>,
  predicate?: (data: Record<string, unknown>) => boolean
): Promise<LatencyStats> {
  const latencies: number[] = [];
  const t0 = performance.now();
  const promises = recipients.map(
    (sock) =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          sock.off(listenEvent, handler);
          reject(new Error(`Timeout waiting for ${listenEvent}`));
        }, 8000);
        const handler = (data: Record<string, unknown>) => {
          if (predicate && !predicate(data)) return;
          clearTimeout(timer);
          sock.off(listenEvent, handler);
          latencies.push(performance.now() - t0);
          resolve();
        };
        sock.on(listenEvent, handler);
      })
  );
  sender.emit('message', payload);
  await Promise.all(promises);
  return summarizeLatencies(latencies);
}

async function runScenarioA_SingleRoom100() {
  const srv = await startEphemeralServer('');
  const allSockets: Socket[] = [];
  try {
    const hostSocket = await connectSocket(srv.baseUrl);
    allSockets.push(hostSocket);
    const hostSnapP = waitForEvent<{
      snapshot: { roomCode: string; selfId: string; sessionToken: string; state: { version: number } };
    }>(hostSocket, 'SYNC_STATE');
    hostSocket.emit('message', {
      type: 'join',
      name: 'Host-0',
      roomName: 'Load Test 100',
      maxCapacity: 100,
      controlMode: 'host-only',
    });
    const hostSnap = (await hostSnapP).snapshot;
    const roomCode = hostSnap.roomCode;

    const { clients, joinLatenciesMs } = await joinClientsBatched(srv.baseUrl, roomCode, 99, 'User');
    for (const c of clients) allSockets.push(c.socket);
    assert.equal(clients.length, 99);

    const recipients = clients.map((c) => c.socket);
    const playStats = await measureBroadcast(hostSocket, recipients, 'PLAY', {
      type: 'play',
      position: 10,
      actionId: 'load-play-1',
      version: hostSnap.state.version,
    });
    const seekStats = await measureBroadcast(hostSocket, recipients, 'SEEK', {
      type: 'seek',
      position: 75.5,
      actionId: 'load-seek-1',
      version: hostSnap.state.version + 1,
    });
    const pauseStats = await measureBroadcast(hostSocket, recipients, 'PAUSE', {
      type: 'pause',
      position: 76.0,
      actionId: 'load-pause-1',
      version: hostSnap.state.version + 2,
    });
    const chatStats = await measureBroadcast(
      hostSocket,
      [hostSocket, ...recipients],
      'CHAT_MESSAGE',
      { type: 'chat', text: '100-user sync fanout check!' },
      (d) => (d.message as { text?: string } | undefined)?.text === '100-user sync fanout check!'
    );
    const reactStats = await measureBroadcast(hostSocket, [hostSocket, ...recipients], 'PLAYER_REACT', {
      type: 'player_react',
      emoji: '🔥',
    });

    const stats = srv.backend.rooms.getRoomStats();
    assert.equal(stats.totalParticipants, 100);

    return {
      scenario: 'A_100_participants_single_room',
      passed: true,
      participants: 100,
      failedJoins: 0,
      joinLatency: summarizeLatencies(joinLatenciesMs),
      playBroadcast: playStats,
      seekBroadcast: seekStats,
      pauseBroadcast: pauseStats,
      chatBroadcast: chatStats,
      reactionBroadcast: reactStats,
    };
  } finally {
    for (const s of allSockets) s.disconnect();
    await srv.close();
  }
}

async function runScenarioB_MultiRoomIsolation() {
  const srv = await startEphemeralServer('');
  const allSockets: Socket[] = [];
  try {
    const rooms: Array<{ code: string; host: Socket; guests: JoinedClient[] }> = [];
    for (let r = 0; r < 10; r++) {
      const host = await connectSocket(srv.baseUrl);
      allSockets.push(host);
      const snapP = waitForEvent<{ snapshot: { roomCode: string; state: { version: number } } }>(
        host,
        'SYNC_STATE'
      );
      host.emit('message', {
        type: 'join',
        name: `Room${r}-Host`,
        roomName: `MultiRoom ${r}`,
        maxCapacity: 20,
      });
      const { snapshot } = await snapP;
      const { clients } = await joinClientsBatched(srv.baseUrl, snapshot.roomCode, 9, `R${r}-G`, 9);
      for (const c of clients) allSockets.push(c.socket);
      rooms.push({ code: snapshot.roomCode, host, guests: clients });
    }

    const roomStats = srv.backend.rooms.getRoomStats();
    assert.equal(roomStats.activeRooms, 10);
    assert.equal(roomStats.totalParticipants, 100);

    let crossRoomLeaks = 0;
    for (let r = 0; r < rooms.length; r++) {
      if (r === 0) continue;
      for (const g of rooms[r].guests) {
        g.socket.on('SEEK', () => {
          crossRoomLeaks += 1;
        });
      }
      rooms[r].host.on('SEEK', () => {
        crossRoomLeaks += 1;
      });
    }

    const room0Latency = await measureBroadcast(
      rooms[0].host,
      rooms[0].guests.map((g) => g.socket),
      'SEEK',
      { type: 'seek', position: 123.4, actionId: 'iso-seek-0', version: 1 }
    );
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(crossRoomLeaks, 0);

    return {
      scenario: 'B_10_rooms_x_10_clients_isolation',
      passed: true,
      activeRooms: 10,
      totalClients: 100,
      crossRoomLeaks,
      room0SeekBroadcast: room0Latency,
    };
  } finally {
    for (const s of allSockets) s.disconnect();
    await srv.close();
  }
}

async function runScenarioC_HighFrequencyBurstAndRateLimit() {
  const srv = await startEphemeralServer('');
  const allSockets: Socket[] = [];
  try {
    const host = await connectSocket(srv.baseUrl);
    allSockets.push(host);
    const snapP = waitForEvent<{ snapshot: { roomCode: string; state: { version: number } } }>(
      host,
      'SYNC_STATE'
    );
    host.emit('message', {
      type: 'join',
      name: 'BurstHost',
      maxCapacity: 100,
      controlMode: 'everyone',
    });
    const { snapshot } = await snapP;
    const { clients } = await joinClientsBatched(srv.baseUrl, snapshot.roomCode, 49, 'BurstUser', 25);
    for (const c of clients) allSockets.push(c.socket);

    // 1. 120ms-spaced drag seek burst from an authorized participant (8 steps)
    const dragger = clients[0].socket;
    const observers = [host, ...clients.slice(1).map((c) => c.socket)];
    const seekStepLatencies: number[] = [];
    let currentVersion = snapshot.state.version;

    for (let step = 1; step <= 8; step++) {
      const targetPos = 30 + step * 15;
      const t0 = performance.now();
      const waiters = observers.map((s) =>
        waitForEvent<{ position: number; version: number }>(s, 'SEEK').then(() => {
          seekStepLatencies.push(performance.now() - t0);
        })
      );
      const ack = await emitWithAck(dragger, {
        type: 'seek',
        position: targetPos,
        actionId: `burst-drag-${step}`,
        version: currentVersion,
      });
      assert.equal(ack.ok, true);
      currentVersion = ack.version ?? currentVersion + 1;
      await Promise.all(waiters);
      await new Promise((r) => setTimeout(r, 120));
    }

    // 2. Concurrent chat & reaction burst from 25 clients
    const burstReceipts: Promise<unknown>[] = [];
    const expectedChats = 25;
    let receivedByHost = 0;
    const hostChatDone = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Chat burst timed out')), 8000);
      host.on('CHAT_MESSAGE', (d: { message?: { text?: string } }) => {
        if (d.message?.text?.startsWith('burst-chat-')) {
          receivedByHost += 1;
          if (receivedByHost === expectedChats) {
            clearTimeout(timer);
            resolve();
          }
        }
      });
    });
    for (let i = 0; i < 25; i++) {
      burstReceipts.push(emitWithAck(clients[i].socket, { type: 'chat', text: `burst-chat-${i}` }));
    }
    await Promise.all([...burstReceipts, hostChatDone]);

    // 3. Single-client flood -> triggers RATE_LIMITED (>25 msg/sec)
    const spammer = clients[1].socket;
    let rateLimitedCount = 0;
    const acks = await Promise.all(
      Array.from({ length: 35 }, (_, idx) =>
        emitWithAck(spammer, { type: 'chat', text: `flood-${idx}` })
      )
    );
    for (const a of acks) {
      if (!a.ok && a.code === 'RATE_LIMITED') rateLimitedCount += 1;
    }
    assert.ok(rateLimitedCount >= 5, `Expected RATE_LIMITED rejections, got ${rateLimitedCount}`);

    return {
      scenario: 'C_burst_drag_seek_and_rate_limit',
      passed: true,
      participants: 50,
      dragSeekSteps: 8,
      dragSeekFanoutLatency: summarizeLatencies(seekStepLatencies),
      concurrentChatsDelivered: receivedByHost,
      rateLimitedRejections: rateLimitedCount,
    };
  } finally {
    for (const s of allSockets) s.disconnect();
    await srv.close();
  }
}

async function runScenarioD_ReconnectStorm() {
  const srv = await startEphemeralServer('');
  const allSockets: Socket[] = [];
  try {
    const host = await connectSocket(srv.baseUrl);
    allSockets.push(host);
    const snapP = waitForEvent<{ snapshot: { roomCode: string } }>(host, 'SYNC_STATE');
    host.emit('message', { type: 'join', name: 'StormHost', maxCapacity: 100 });
    const { snapshot } = await snapP;
    const roomCode = snapshot.roomCode;

    const { clients } = await joinClientsBatched(srv.baseUrl, roomCode, 99, 'StormUser', 25);
    for (const c of clients) allSockets.push(c.socket);
    assert.equal(srv.backend.rooms.getRoomStats().totalParticipants, 100);

    // Disconnect 50 clients simultaneously
    const dropTargets = clients.slice(0, 50);
    for (const c of dropTargets) {
      c.socket.disconnect();
    }
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(srv.backend.rooms.getRoomStats().totalParticipants, 50);

    // Reconnect all 50 with their saved sessionTokens
    const reconnectLatencies: number[] = [];
    for (let offset = 0; offset < dropTargets.length; offset += 25) {
      const batch = dropTargets.slice(offset, offset + 25);
      await Promise.all(
        batch.map(async (prev, idx) => {
          const t0 = performance.now();
          const s = await connectSocket(srv.baseUrl);
          allSockets.push(s);
          const recSnapP = waitForEvent<{ snapshot: { selfId: string } }>(s, 'SYNC_STATE');
          s.emit('message', {
            type: 'join',
            roomCode,
            name: `StormUser-${offset + idx}`,
            sessionToken: prev.sessionToken,
          });
          await recSnapP;
          reconnectLatencies.push(performance.now() - t0);
        })
      );
    }

    const finalCount = srv.backend.rooms.getRoomStats().totalParticipants;
    assert.equal(finalCount, 100);

    return {
      scenario: 'D_50pct_disconnect_reconnect_storm',
      passed: true,
      reconnectedClients: 50,
      convergedParticipants: finalCount,
      reconnectLatency: summarizeLatencies(reconnectLatencies),
    };
  } finally {
    for (const s of allSockets) s.disconnect();
    await srv.close();
  }
}

async function runScenarioE_CapacityAndWaitlist() {
  const srv = await startEphemeralServer('');
  const allSockets: Socket[] = [];
  try {
    // 1. 100-cap room rejects 101st with ROOM_FULL
    const host = await connectSocket(srv.baseUrl);
    allSockets.push(host);
    const snapP = waitForEvent<{ snapshot: { roomCode: string } }>(host, 'SYNC_STATE');
    host.emit('message', {
      type: 'join',
      name: 'CapHost',
      maxCapacity: 100,
      waitingRoomEnabled: false,
    });
    const roomCode = (await snapP).snapshot.roomCode;
    const { clients } = await joinClientsBatched(srv.baseUrl, roomCode, 99, 'CapUser', 25);
    for (const c of clients) allSockets.push(c.socket);

    const overflow = await connectSocket(srv.baseUrl);
    allSockets.push(overflow);
    const fullErrP = waitForEvent<{ code: string; message: string }>(overflow, 'ROOM_FULL');
    overflow.emit('message', { type: 'join', roomCode, name: 'User101' });
    const fullErr = await fullErrP;
    assert.equal(fullErr.code, 'ROOM_FULL');

    // 2. Waiting room admission flow
    const waitHost = await connectSocket(srv.baseUrl);
    allSockets.push(waitHost);
    const wHostSnapP = waitForEvent<{ snapshot: { roomCode: string } }>(waitHost, 'SYNC_STATE');
    waitHost.emit('message', {
      type: 'join',
      name: 'WaitHost',
      maxCapacity: 50,
      waitingRoomEnabled: true,
    });
    const waitRoomCode = (await wHostSnapP).snapshot.roomCode;

    const guest = await connectSocket(srv.baseUrl);
    allSockets.push(guest);
    const waitEnterP = waitForEvent<{ waitingId: string }>(guest, 'WAITING_ROOM_ENTER');
    guest.emit('message', { type: 'join', roomCode: waitRoomCode, name: 'WaitGuest' });
    const waitEnter = await waitEnterP;

    const admittedSnapP = waitForEvent<{ snapshot: { roomCode: string } }>(guest, 'SYNC_STATE');
    waitHost.emit('message', { type: 'waiting_admit', targetWaitingId: waitEnter.waitingId });
    const admitted = await admittedSnapP;
    assert.equal(admitted.snapshot.roomCode, waitRoomCode);

    return {
      scenario: 'E_capacity_cap_and_waiting_room',
      passed: true,
      roomFullRejectedCode: fullErr.code,
      waitingRoomAdmitted: true,
    };
  } finally {
    for (const s of allSockets) s.disconnect();
    await srv.close();
  }
}

async function runScenarioF_MultiInstanceRedis() {
  const redisUrl = process.env.REDIS_URL?.trim() || '';
  if (!redisUrl) {
    return {
      scenario: 'F_multi_instance_redis_adapter',
      passed: true,
      status: 'skipped_no_redis',
      note: 'REDIS_URL is not configured in this environment; single-node in-memory coordinator active.',
    };
  }

  const srv1 = await startEphemeralServer(redisUrl);
  const srv2 = await startEphemeralServer(redisUrl);
  const allSockets: Socket[] = [];
  try {
    const c1 = await connectSocket(srv1.baseUrl);
    const c2 = await connectSocket(srv2.baseUrl);
    allSockets.push(c1, c2);

    const c1SnapP = waitForEvent<{ snapshot: { roomCode: string; state: { version: number } } }>(
      c1,
      'SYNC_STATE'
    );
    c1.emit('message', { type: 'join', name: 'Node1Host' });
    const snap1 = (await c1SnapP).snapshot;

    const c2SnapP = waitForEvent<{ snapshot: { roomCode: string } }>(c2, 'SYNC_STATE');
    c2.emit('message', { type: 'join', roomCode: snap1.roomCode, name: 'Node2Guest' });
    await c2SnapP;

    const t0 = performance.now();
    const seekP = waitForEvent<{ position: number }>(c2, 'SEEK');
    c1.emit('message', {
      type: 'seek',
      position: 88.5,
      actionId: 'cross-instance-1',
      version: snap1.state.version,
    });
    const seekEvt = await seekP;
    const crossInstanceLatencyMs = Number((performance.now() - t0).toFixed(2));
    assert.equal(seekEvt.position, 88.5);

    return {
      scenario: 'F_multi_instance_redis_adapter',
      passed: true,
      status: 'executed_with_redis',
      crossInstanceLatencyMs,
    };
  } finally {
    for (const s of allSockets) s.disconnect();
    await Promise.all([srv1.close(), srv2.close()]);
  }
}

async function main() {
  const suiteStart = performance.now();
  const results = [
    await runScenarioA_SingleRoom100(),
    await runScenarioB_MultiRoomIsolation(),
    await runScenarioC_HighFrequencyBurstAndRateLimit(),
    await runScenarioD_ReconnectStorm(),
    await runScenarioE_CapacityAndWaitlist(),
    await runScenarioF_MultiInstanceRedis(),
  ];
  const totalDurationMs = Math.round(performance.now() - suiteStart);

  console.log('\n=== WATCH TOGETHER CONCURRENT LOAD TEST RESULTS ===');
  console.log(JSON.stringify({ totalDurationMs, results }, null, 2));
}

main().catch((err) => {
  console.error('Load test failed:', err);
  process.exit(1);
});
