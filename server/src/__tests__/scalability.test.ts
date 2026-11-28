import assert from 'node:assert/strict';
import test from 'node:test';
import { issueInviteToken, issueSessionToken, verifyInviteToken, verifySessionToken } from '../auth.ts';
import { MetricsCollector } from '../metrics.ts';
import { RoomManager, type ClientTransport } from '../rooms.ts';
import { MongoPersistenceStore } from '../store/mongoStore.ts';
import { RedisCoordinator } from '../store/redisStore.ts';

class MockTransport implements ClientTransport {
  readonly id: string;
  readonly kind = 'socketio' as const;
  open = true;
  readonly sent: Array<{ canonicalEvent: string; legacyType: string; payload: Record<string, unknown> }> = [];
  readonly channels = new Set<string>();

  constructor(id: string) {
    this.id = id;
  }

  isOpen(): boolean {
    return this.open;
  }

  send(canonicalEvent: string, legacyType: string, payload: Record<string, unknown>): void {
    this.sent.push({ canonicalEvent, legacyType, payload });
  }

  joinChannel(channel: string): void {
    this.channels.add(channel);
  }

  leaveChannel(channel: string): void {
    this.channels.delete(channel);
  }

  close(): void {
    this.open = false;
  }
}

test('Auth HMAC-SHA256 session & invite tokens verify validly and reject tampering/expiration', () => {
  const sessionToken = issueSessionToken({
    sub: 'sess-123',
    roomCode: 'AB12CD',
    role: 'host',
  });
  const parsed = verifySessionToken(sessionToken);
  assert.ok(parsed);
  assert.equal(parsed.sub, 'sess-123');
  assert.equal(parsed.roomCode, 'AB12CD');
  assert.equal(parsed.role, 'host');

  const tampered = `${sessionToken.slice(0, -4)}XXXX`;
  assert.equal(verifySessionToken(tampered), null);

  const expired = issueSessionToken({ sub: 's2', roomCode: 'AB12CD', role: 'participant' }, -10);
  assert.equal(verifySessionToken(expired), null);

  const invite = issueInviteToken('AB12CD', 'Arjun');
  assert.ok(verifyInviteToken(invite, 'AB12CD'));
  assert.equal(verifyInviteToken(invite, 'ZZZZZZ'), null);
});

test('RedisCoordinator enforces capacity caps, waiting room promotion, duplicate reconnect, and rate limits', async () => {
  const redis = new RedisCoordinator();
  const mode = await redis.init('');
  assert.equal(mode, 'memory');

  const meta = { maxCapacity: 2, locked: false, waitingRoomEnabled: false };
  const r1 = await redis.tryAdmitOrWaitlist('ROOM99', 's1', 'm1', meta);
  const r2 = await redis.tryAdmitOrWaitlist('ROOM99', 's2', 'm2', meta);
  const r3 = await redis.tryAdmitOrWaitlist('ROOM99', 's3', 'm3', meta);
  const r2Reconnect = await redis.tryAdmitOrWaitlist('ROOM99', 's2', 'm2-new', meta);

  assert.equal(r1.outcome, 'ADMITTED');
  assert.equal(r2.outcome, 'ADMITTED');
  assert.equal(r3.outcome, 'ROOM_FULL');
  assert.equal(r2Reconnect.outcome, 'RECONNECTED');
  assert.equal(r2Reconnect.currentCount, 2);

  // Waiting room flow
  const waitMeta = { maxCapacity: 10, locked: false, waitingRoomEnabled: true };
  await redis.syncRoomMeta('WAIT01', waitMeta);
  const w1 = await redis.tryAdmitOrWaitlist('WAIT01', 's-guest', 'g1', waitMeta);
  assert.equal(w1.outcome, 'WAITLISTED');
  const promoted = await redis.promoteFromWaitlist('WAIT01', 's-guest', 'g1', 10);
  assert.equal(promoted.ok, true);

  // Sliding-window rate limit check (limit 3/sec)
  assert.equal(await redis.checkRateLimit('rl-user', 3), true);
  assert.equal(await redis.checkRateLimit('rl-user', 3), true);
  assert.equal(await redis.checkRateLimit('rl-user', 3), true);
  assert.equal(await redis.checkRateLimit('rl-user', 3), false);

  await redis.close();
});

test('MongoPersistenceStore supports cursor-based chronological chat history pagination', async () => {
  const mongo = new MongoPersistenceStore();
  await mongo.init('');

  for (let i = 1; i <= 15; i++) {
    await mongo.appendChatMessage({
      id: `msg-${i}`,
      roomCode: 'HIST01',
      authorId: 'u1',
      authorName: 'Arjun',
      text: `Message ${i}`,
      createdAt: 1000 + i * 100,
      reactions: {},
    });
  }

  const page1 = await mongo.fetchChatHistory('HIST01', undefined, 5);
  assert.equal(page1.messages.length, 5);
  assert.equal(page1.hasMore, true);
  assert.equal(page1.messages[0].text, 'Message 11');
  assert.equal(page1.messages[4].text, 'Message 15');

  const page2 = await mongo.fetchChatHistory('HIST01', page1.messages[0].createdAt, 5);
  assert.equal(page2.messages.length, 5);
  assert.equal(page2.hasMore, true);
  assert.equal(page2.messages[0].text, 'Message 6');
  assert.equal(page2.messages[4].text, 'Message 10');

  await mongo.close();
});

test('RoomManager emits O(N) delta presence events, enforces 3-tier RBAC, and handles waiting room admit/reject', async () => {
  const redis = new RedisCoordinator();
  const mongo = new MongoPersistenceStore();
  const metrics = new MetricsCollector();
  await redis.init('');
  await mongo.init('');

  const roomBroadcasts: Array<{ roomCode: string; event: string; payload: Record<string, unknown> }> = [];
  const rooms = new RoomManager({
    redis,
    mongo,
    metrics,
    socketIoEmitter: {
      emitToRoom: (roomCode, event, payload) => {
        roomBroadcasts.push({ roomCode, event, payload });
      },
    },
  });

  const hostT = new MockTransport('sock-host');
  const modT = new MockTransport('sock-mod');
  const guestT = new MockTransport('sock-guest');
  const deniedT = new MockTransport('sock-denied');

  rooms.initConnection(hostT);
  rooms.initConnection(modT);
  rooms.initConnection(guestT);
  rooms.initConnection(deniedT);

  await rooms.handleMessage(hostT, {
    type: 'join',
    name: 'HostArjun',
    roomName: 'Large Lounge',
    maxCapacity: 100,
    waitingRoomEnabled: false,
    videoUrl: '',
    videoId: 'featured',
    videoTitle: 'Movie Night',
    durationSec: 600,
  });

  const hostSync = hostT.sent.find((s) => s.canonicalEvent === 'SYNC_STATE');
  assert.ok(hostSync);
  const snap = hostSync.payload.snapshot as { roomCode: string; sessionToken: string; selfId: string };
  const roomCode = snap.roomCode;

  // Join second user -> USER_JOINED delta (not full members array dump)
  await rooms.handleMessage(modT, {
    type: 'join',
    roomCode,
    name: 'ModPriya',
    videoUrl: '',
    videoId: 'featured',
    videoTitle: 'Movie Night',
    durationSec: 600,
  });

  const joinedEvent = roomBroadcasts.find(
    (b) => b.event === 'USER_JOINED' && (b.payload.member as { name: string }).name === 'ModPriya'
  );
  assert.ok(joinedEvent);
  assert.equal((joinedEvent.payload.member as { name: string }).name, 'ModPriya');
  const modId = (joinedEvent.payload.member as { id: string }).id;

  // Host promotes ModPriya to moderator and enables waiting room
  await rooms.handleMessage(hostT, { type: 'role_update', targetMemberId: modId, role: 'moderator' });
  assert.ok(roomBroadcasts.some((b) => b.event === 'ROLE_UPDATED' && b.payload.role === 'moderator'));

  await rooms.handleMessage(hostT, { type: 'update_settings', waitingRoomEnabled: true });

  // Guest joins while waitingRoomEnabled -> enters waiting room
  await rooms.handleMessage(guestT, {
    type: 'join',
    roomCode,
    name: 'GuestRohan',
    videoUrl: '',
    videoId: 'featured',
    videoTitle: 'Movie Night',
    durationSec: 600,
  });
  const waitEnter = guestT.sent.find((s) => s.canonicalEvent === 'WAITING_ROOM_ENTER');
  assert.ok(waitEnter);
  const waitingId = waitEnter.payload.waitingId as string;

  // Moderator admits GuestRohan
  await rooms.handleMessage(modT, { type: 'waiting_admit', targetWaitingId: waitingId });
  const guestSync = guestT.sent.find((s) => s.canonicalEvent === 'SYNC_STATE');
  assert.ok(guestSync);

  // Another guest rejected
  await rooms.handleMessage(deniedT, {
    type: 'join',
    roomCode,
    name: 'BlockedGuest',
    videoUrl: '',
    videoId: 'featured',
    videoTitle: 'Movie Night',
    durationSec: 600,
  });
  const waitEnter2 = deniedT.sent.find((s) => s.canonicalEvent === 'WAITING_ROOM_ENTER');
  assert.ok(waitEnter2);
  await rooms.handleMessage(modT, {
    type: 'waiting_reject',
    targetWaitingId: waitEnter2.payload.waitingId as string,
  });
  assert.ok(deniedT.sent.some((s) => s.canonicalEvent === 'WAITING_ROOM_REJECTED'));

  // Moderator cannot mute Host
  const hostMemberId = snap.selfId;
  await rooms.handleMessage(modT, { type: 'mute_member', targetMemberId: hostMemberId, muted: true });
  assert.ok(modT.sent.some((s) => s.canonicalEvent === 'ERROR'));

  await redis.close();
  await mongo.close();
});

test('Creating a room with waitingRoomEnabled=true admits the host immediately and waitlists uninvited guests', async () => {
  const redis = new RedisCoordinator();
  const mongo = new MongoPersistenceStore();
  const metrics = new MetricsCollector();
  await redis.init('');
  await mongo.init('');

  const rooms = new RoomManager({ redis, mongo, metrics });
  const hostT = new MockTransport('sock-wait-host');
  const uninvitedT = new MockTransport('sock-wait-guest');
  const invitedT = new MockTransport('sock-wait-invited');

  rooms.initConnection(hostT);
  rooms.initConnection(uninvitedT);
  rooms.initConnection(invitedT);

  await rooms.handleMessage(hostT, {
    type: 'join',
    name: 'HostCreator',
    roomName: 'Gated Room',
    waitingRoomEnabled: true,
  });

  const hostSync = hostT.sent.find((s) => s.canonicalEvent === 'SYNC_STATE');
  assert.ok(hostSync, 'Host creator should be admitted immediately instead of waitlisted');
  const snap = hostSync.payload.snapshot as { roomCode: string; selfId: string };
  assert.equal(hostT.sent.some((s) => s.canonicalEvent === 'WAITING_ROOM_ENTER'), false);

  await rooms.handleMessage(uninvitedT, {
    type: 'join',
    roomCode: snap.roomCode,
    name: 'UninvitedGuest',
  });
  assert.ok(
    uninvitedT.sent.some((s) => s.canonicalEvent === 'WAITING_ROOM_ENTER'),
    'Uninvited guest should enter waiting room'
  );

  const inviteToken = issueInviteToken(snap.roomCode, snap.selfId);
  await rooms.handleMessage(invitedT, {
    type: 'join',
    roomCode: snap.roomCode,
    name: 'InvitedGuest',
    inviteToken,
  });
  assert.ok(
    invitedT.sent.some((s) => s.canonicalEvent === 'SYNC_STATE'),
    'Invited guest should bypass waiting room'
  );

  await redis.close();
  await mongo.close();
});
