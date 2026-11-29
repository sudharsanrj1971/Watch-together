import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { io as ioClient, type Socket } from 'socket.io-client';
import WebSocket from 'ws';
import { attachStudySyncBackend } from '../serverCore.js';
import { createInMemoryClusterBus } from '../store/redisStore.js';

function startNode(clusterBus: ReturnType<typeof createInMemoryClusterBus>) {
  const app = express();
  const server = http.createServer(app);
  const backend = attachStudySyncBackend(app, server, { clusterBus });
  return new Promise<{
    server: http.Server;
    port: number;
    cleanup: () => void;
    readyPromise: Promise<void>;
  }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({
        server,
        port: addr.port,
        cleanup: backend.cleanup,
        readyPromise: backend.readyPromise,
      });
    });
  });
}

function connectSocketIo(port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = ioClient(`http://127.0.0.1:${port}`, {
      transports: ['websocket'],
      forceNew: true,
    });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}

function connectRawWs(port: number): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

function waitSocketIoEvent<T = Record<string, unknown>>(socket: Socket, event: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), 4000);
    socket.once(event, (data: T) => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

function waitWsMessage<T = Record<string, unknown>>(
  ws: WebSocket,
  predicate: (msg: Record<string, unknown>) => boolean
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error('Timed out waiting for ws message'));
    }, 4000);
    const onMsg = (raw: WebSocket.RawData) => {
      const parsed = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
      if (predicate(parsed)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(parsed as T);
      }
    };
    ws.on('message', onMsg);
  });
}

describe('Multi-Instance Room Coordination (INF-01)', () => {
  const clusterBus = createInMemoryClusterBus();
  let nodeA: Awaited<ReturnType<typeof startNode>>;
  let nodeB: Awaited<ReturnType<typeof startNode>>;

  before(async () => {
    nodeA = await startNode(clusterBus);
    nodeB = await startNode(clusterBus);
    await Promise.all([nodeA.readyPromise, nodeB.readyPromise]);
  });

  after(async () => {
    nodeA.cleanup();
    nodeB.cleanup();
    nodeA.server.closeAllConnections?.();
    nodeB.server.closeAllConnections?.();
    await new Promise<void>((r) => nodeA.server.close(() => r()));
    await new Promise<void>((r) => nodeB.server.close(() => r()));
  });

  it('connects Socket.IO host on Node A and /ws guest on Node B across shared bus', async () => {
    const socketsToClose: Socket[] = [];
    const wsToClose: WebSocket[] = [];
    try {
      const host = await connectSocketIo(nodeA.port);
      socketsToClose.push(host);
      const snapPromise = waitSocketIoEvent<{
        snapshot: { roomCode: string; selfId: string; sessionToken: string; state: { version: number } };
      }>(host, 'SYNC_STATE');
      host.emit('JOIN', {
        name: 'NodeAHost',
        roomName: 'Cluster Cinema',
        isPublic: true,
        waitingRoomEnabled: false,
      });
      const hostSnap = (await snapPromise).snapshot;
      assert.match(hostSnap.roomCode, /^[A-Z0-9]{6}$/);

      // Allow ROOM_DOC_SYNC microtask to propagate
      await new Promise((r) => setTimeout(r, 30));

      // Guest joins on Node B via raw /ws (Chrome Extension transport)
      const guestWs = await connectRawWs(nodeB.port);
      wsToClose.push(guestWs);
      const guestSnapPromise = waitWsMessage<{
        snapshot: { roomCode: string; selfId: string; members: Array<{ id: string; name: string }> };
      }>(guestWs, (m) => m.type === 'state_snapshot');
      guestWs.send(
        JSON.stringify({
          type: 'join',
          roomCode: hostSnap.roomCode,
          name: 'NodeBExtGuest',
        })
      );
      const guestSnap = (await guestSnapPromise).snapshot;
      assert.equal(guestSnap.roomCode, hostSnap.roomCode);
      assert.equal(guestSnap.members.length, 2);

      // REST /api/rooms/public and /api/rooms/:code/messages on Node B recognize Node A's room & session token
      const pubRes = await fetch(`http://127.0.0.1:${nodeB.port}/api/rooms/public`);
      assert.equal(pubRes.status, 200);
      const pubJson = (await pubRes.json()) as {
        rooms: Array<{ roomCode: string; memberCount: number }>;
      };
      const listed = pubJson.rooms.find((r) => r.roomCode === hostSnap.roomCode);
      assert.ok(listed, 'Public room created on Node A must appear on Node B');
      assert.equal(listed.memberCount, 2);

      const msgRes = await fetch(
        `http://127.0.0.1:${nodeB.port}/api/rooms/${hostSnap.roomCode}/messages`,
        {
          headers: { Authorization: `Bearer ${hostSnap.sessionToken}` },
        }
      );
      assert.equal(msgRes.status, 200);

      // Cross-node SEEK fanout (Host on Node A -> /ws Guest on Node B, zero host echo)
      let hostSeekEchoes = 0;
      host.on('SEEK', (ev: { actorId?: string }) => {
        if (ev.actorId === hostSnap.selfId) hostSeekEchoes += 1;
      });
      const guestSeekPromise = waitWsMessage<{ position: number; actorId: string }>(
        guestWs,
        (m) => m.type === 'seek'
      );
      host.emit('SEEK', {
        position: 142.5,
        actionId: 'cluster-seek-1',
        version: hostSnap.state.version,
      });
      const seekEv = await guestSeekPromise;
      assert.equal(seekEv.position, 142.5);
      assert.equal(seekEv.actorId, hostSnap.selfId);
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(hostSeekEchoes, 0);

      // Cross-node rtc_signal (Guest on Node B -> Host on Node A)
      const hostRtcPromise = waitSocketIoEvent<{
        fromMemberId: string;
        signal: { kind: string; candidate: string };
      }>(host, 'RTC_SIGNAL');
      guestWs.send(
        JSON.stringify({
          type: 'rtc_signal',
          targetMemberId: hostSnap.selfId,
          signal: { kind: 'ice', candidate: 'ice-cross-node-ok' },
        })
      );
      const rtcPayload = await hostRtcPromise;
      assert.equal(rtcPayload.fromMemberId, guestSnap.selfId);
      assert.deepEqual(rtcPayload.signal, { kind: 'ice', candidate: 'ice-cross-node-ok' });

      // Cross-node waiting room admit
      host.emit('message', { type: 'update_settings', waitingRoomEnabled: true });
      await new Promise((r) => setTimeout(r, 30));

      const waitWs = await connectRawWs(nodeB.port);
      wsToClose.push(waitWs);
      const hostWaitListPromise = waitSocketIoEvent<{
        waitingMembers: Array<{ id: string; name: string }>;
      }>(host, 'WAITING_ROOM_UPDATE');
      const waitEnterPromise = waitWsMessage<{ waitingId: string }>(
        waitWs,
        (m) => m.type === 'waiting_room_enter'
      );
      waitWs.send(
        JSON.stringify({
          type: 'join',
          roomCode: hostSnap.roomCode,
          name: 'WaitGuestB',
        })
      );
      const waitEnter = await waitEnterPromise;
      const waitList = await hostWaitListPromise;
      assert.ok(waitList.waitingMembers.some((w) => w.id === waitEnter.waitingId));

      const admittedSnapPromise = waitWsMessage<{ snapshot: { selfId: string } }>(
        waitWs,
        (m) => m.type === 'state_snapshot'
      );
      host.emit('message', { type: 'waiting_admit', targetWaitingId: waitEnter.waitingId });
      const admitted = await admittedSnapPromise;
      assert.equal(admitted.snapshot.selfId, waitEnter.waitingId);

      // Cross-node host failover when Node A host disconnects
      const guestHostPromoted = waitWsMessage<{ newHostId: string }>(
        guestWs,
        (m) => m.type === 'host_transfer'
      );
      host.disconnect();
      const promoted = await guestHostPromoted;
      assert.equal(promoted.newHostId, guestSnap.selfId);
    } finally {
      for (const s of socketsToClose) {
        try {
          s.disconnect();
        } catch {
          // ignore
        }
      }
      for (const w of wsToClose) {
        try {
          w.terminate();
        } catch {
          // ignore
        }
      }
    }
  });
});
