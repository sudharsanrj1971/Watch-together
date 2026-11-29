import { createAdapter } from '@socket.io/redis-adapter';
import { Redis } from 'ioredis';
import { logEvent } from '../logger.js';

export type AdmissionOutcome =
  | 'ADMITTED'
  | 'RECONNECTED'
  | 'WAITLISTED'
  | 'ROOM_FULL'
  | 'ROOM_LOCKED';

export interface AdmissionResult {
  outcome: AdmissionOutcome;
  currentCount: number;
  maxCapacity: number;
  waitingCount: number;
}

export interface RoomCoordinationMeta {
  maxCapacity: number;
  locked: boolean;
  waitingRoomEnabled: boolean;
}

// Atomic Lua script for multi-instance admission control:
// KEYS[1] = wt:room:{code}:meta (hash)
// KEYS[2] = wt:room:{code}:members (hash: sessionKey -> memberId)
// KEYS[3] = wt:room:{code}:waiting (hash: sessionKey -> joinedAt)
// ARGV[1] = sessionKey
// ARGV[2] = memberId
// ARGV[3] = defaultMaxCapacity
// ARGV[4] = nowMs
// ARGV[5] = bypassWaitlist ('1' | '0')
const ADMIT_LUA_SCRIPT = `
local metaKey = KEYS[1]
local membersKey = KEYS[2]
local waitingKey = KEYS[3]
local sessionKey = ARGV[1]
local memberId = ARGV[2]
local defaultMaxCap = tonumber(ARGV[3]) or 100
local nowMs = ARGV[4]
local bypassWaitlist = ARGV[5] == '1'

local maxCap = tonumber(redis.call('HGET', metaKey, 'maxCapacity')) or defaultMaxCap
local locked = redis.call('HGET', metaKey, 'locked') == '1'
local waitingEnabled = (not bypassWaitlist) and (redis.call('HGET', metaKey, 'waitingRoomEnabled') == '1')

local existingMember = redis.call('HGET', membersKey, sessionKey)
if existingMember then
  redis.call('HSET', membersKey, sessionKey, memberId)
  local count = redis.call('HLEN', membersKey)
  local waitCount = redis.call('HLEN', waitingKey)
  return { 'RECONNECTED', count, maxCap, waitCount }
end

if locked then
  local count = redis.call('HLEN', membersKey)
  local waitCount = redis.call('HLEN', waitingKey)
  return { 'ROOM_LOCKED', count, maxCap, waitCount }
end

local count = redis.call('HLEN', membersKey)
if count >= maxCap or waitingEnabled then
  if waitingEnabled then
    redis.call('HSET', waitingKey, sessionKey, nowMs)
    local waitCount = redis.call('HLEN', waitingKey)
    return { 'WAITLISTED', count, maxCap, waitCount }
  end
  local waitCount = redis.call('HLEN', waitingKey)
  return { 'ROOM_FULL', count, maxCap, waitCount }
end

redis.call('HSET', membersKey, sessionKey, memberId)
redis.call('HDEL', waitingKey, sessionKey)
redis.call('EXPIRE', membersKey, 86400)
redis.call('EXPIRE', metaKey, 86400)
local newCount = redis.call('HLEN', membersKey)
local waitCount = redis.call('HLEN', waitingKey)
return { 'ADMITTED', newCount, maxCap, waitCount }
`;

// Atomic sliding-window rate limiter Lua script:
// KEYS[1] = wt:rl:{bucket}
// ARGV[1] = nowMs
// ARGV[2] = windowMs
// ARGV[3] = limit
// ARGV[4] = uniqueMember
const RATE_LIMIT_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
local count = redis.call('ZCARD', key)
if count >= limit then
  return 0
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window + 1000)
return 1
`;

export interface ClusterBusEnvelope {
  originNodeId: string;
  kind:
    | 'ROOM_DOC_SYNC'
    | 'WS_ROOM_EVENT'
    | 'TARGET_MEMBER_EVENT'
    | 'STAFF_EVENT'
    | 'WAITING_DECISION'
    | 'ROOM_ENDED';
  roomCode: string;
  payload: Record<string, unknown>;
}

export interface ClusterBusBridge {
  publish(channel: string, message: string): Promise<void>;
  subscribe(channel: string, handler: (message: string) => void): () => void;
  sharedKv?: {
    meta: Map<string, RoomCoordinationMeta>;
    members: Map<string, Map<string, string>>;
    waiting: Map<string, Map<string, number>>;
    roomDocs: Map<string, string>;
    publicRooms: Map<string, string>;
  };
}

export function createInMemoryClusterBus(): ClusterBusBridge {
  const listeners = new Map<string, Set<(message: string) => void>>();
  const sharedKv = {
    meta: new Map<string, RoomCoordinationMeta>(),
    members: new Map<string, Map<string, string>>(),
    waiting: new Map<string, Map<string, number>>(),
    roomDocs: new Map<string, string>(),
    publicRooms: new Map<string, string>(),
  };
  return {
    sharedKv,
    async publish(channel, message) {
      const subs = listeners.get(channel);
      if (!subs) return;
      for (const fn of subs) {
        queueMicrotask(() => fn(message));
      }
    },
    subscribe(channel, handler) {
      let subs = listeners.get(channel);
      if (!subs) {
        subs = new Set();
        listeners.set(channel, subs);
      }
      subs.add(handler);
      return () => {
        subs?.delete(handler);
      };
    },
  };
}

const CLUSTER_BUS_CHANNEL = 'wt:cluster:bus';

const UNLOCK_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

export class RedisCoordinator {
  private cmdClient: Redis | null = null;
  private pubClient: Redis | null = null;
  private subClient: Redis | null = null;
  private clusterPubClient: Redis | null = null;
  private clusterSubClient: Redis | null = null;
  private mode: 'redis' | 'memory' = 'memory';
  private lastLatencyMs: number | null = null;
  private admitSha: string | null = null;
  private rateLimitSha: string | null = null;
  private unlockSha: string | null = null;

  private clusterHandlers = new Set<(env: ClusterBusEnvelope) => void>();
  private externalBus: ClusterBusBridge | null = null;
  private externalBusUnsub: (() => void) | null = null;

  // In-memory atomic fallback state (plus shared simulated doc map when externalBus attached)
  private memMeta = new Map<string, RoomCoordinationMeta>();
  private memMembers = new Map<string, Map<string, string>>();
  private memWaiting = new Map<string, Map<string, number>>();
  private readonly memRateWindows = new Map<string, number[]>();
  private memRoomDocs = new Map<string, string>();
  private memPublicRooms = new Map<string, string>();

  attachClusterBridge(bridge: ClusterBusBridge): void {
    this.externalBusUnsub?.();
    this.externalBus = bridge;
    if (bridge.sharedKv) {
      this.memMeta = bridge.sharedKv.meta;
      this.memMembers = bridge.sharedKv.members;
      this.memWaiting = bridge.sharedKv.waiting;
      this.memRoomDocs = bridge.sharedKv.roomDocs;
      this.memPublicRooms = bridge.sharedKv.publicRooms;
    }
    this.externalBusUnsub = bridge.subscribe(CLUSTER_BUS_CHANNEL, (raw) => {
      try {
        const parsed = JSON.parse(raw) as ClusterBusEnvelope;
        for (const handler of this.clusterHandlers) {
          handler(parsed);
        }
      } catch {
        // ignore malformed bus payload
      }
    });
  }

  onClusterEvent(handler: (env: ClusterBusEnvelope) => void): () => void {
    this.clusterHandlers.add(handler);
    return () => {
      this.clusterHandlers.delete(handler);
    };
  }

  hasClusterBus(): boolean {
    return this.mode === 'redis' || this.externalBus !== null;
  }

  async publishClusterEvent(env: ClusterBusEnvelope): Promise<void> {
    const serialized = JSON.stringify(env);
    if (this.mode === 'redis' && this.clusterPubClient) {
      await this.clusterPubClient.publish(CLUSTER_BUS_CHANNEL, serialized).catch((err) => {
        logEvent('warn', 'redis_cluster_publish_failed', {
          error: err instanceof Error ? err.message : String(err),
        });
      });
      return;
    }
    if (this.externalBus) {
      await this.externalBus.publish(CLUSTER_BUS_CHANNEL, serialized);
    }
  }

  async init(redisUrl = process.env.REDIS_URL?.trim()): Promise<'redis' | 'memory'> {
    if (!redisUrl) {
      this.mode = 'memory';
      logEvent('info', 'redis_coordinator_fallback', {
        mode: 'memory',
        reason: 'REDIS_URL not configured',
      });
      return 'memory';
    }

    try {
      const opts = {
        maxRetriesPerRequest: 2,
        enableReadyCheck: true,
        lazyConnect: true,
        connectTimeout: 1500,
        retryStrategy: (times: number) => (this.mode === 'redis' ? Math.min(times * 200, 2000) : null),
      };
      this.cmdClient = new Redis(redisUrl, opts);
      this.pubClient = new Redis(redisUrl, opts);
      this.subClient = this.pubClient.duplicate();
      this.clusterPubClient = new Redis(redisUrl, opts);
      this.clusterSubClient = this.clusterPubClient.duplicate();

      for (const [label, client] of [
        ['cmd', this.cmdClient],
        ['pub', this.pubClient],
        ['sub', this.subClient],
        ['cluster_pub', this.clusterPubClient],
        ['cluster_sub', this.clusterSubClient],
      ] as const) {
        client.on('error', (err) => {
          if (this.mode === 'redis') {
            logEvent('warn', `redis_${label}_error`, { error: err.message });
          }
        });
      }

      await Promise.all([
        this.cmdClient.connect(),
        this.pubClient.connect(),
        this.subClient.connect(),
        this.clusterPubClient.connect(),
        this.clusterSubClient.connect(),
      ]);

      const start = performance.now();
      await this.cmdClient.ping();
      this.lastLatencyMs = Number((performance.now() - start).toFixed(2));

      this.admitSha = (await this.cmdClient.script('LOAD', ADMIT_LUA_SCRIPT)) as string;
      this.rateLimitSha = (await this.cmdClient.script('LOAD', RATE_LIMIT_LUA)) as string;
      this.unlockSha = (await this.cmdClient.script('LOAD', UNLOCK_LUA)) as string;

      this.clusterSubClient.on('message', (channel, raw) => {
        if (channel !== CLUSTER_BUS_CHANNEL) return;
        try {
          const parsed = JSON.parse(raw) as ClusterBusEnvelope;
          for (const handler of this.clusterHandlers) {
            handler(parsed);
          }
        } catch {
          // ignore
        }
      });
      await this.clusterSubClient.subscribe(CLUSTER_BUS_CHANNEL);

      this.mode = 'redis';

      logEvent('info', 'redis_coordinator_connected', {
        mode: 'redis',
        latencyMs: this.lastLatencyMs,
      });
      return 'redis';
    } catch (err) {
      await this.closeClientsOnly();
      this.mode = 'memory';
      logEvent('info', 'redis_coordinator_fallback', {
        mode: 'memory',
        reason: err instanceof Error ? err.message : String(err),
      });
      return 'memory';
    }
  }

  getMode(): 'redis' | 'memory' {
    return this.mode;
  }

  getLatencyMs(): number | null {
    return this.lastLatencyMs;
  }

  async refreshPing(): Promise<number | null> {
    if (this.mode !== 'redis' || !this.cmdClient) {
      this.lastLatencyMs = null;
      return null;
    }
    try {
      const start = performance.now();
      await this.cmdClient.ping();
      this.lastLatencyMs = Number((performance.now() - start).toFixed(2));
      return this.lastLatencyMs;
    } catch {
      return null;
    }
  }

  createSocketIoAdapter(): ReturnType<typeof createAdapter> | null {
    if (this.mode !== 'redis' || !this.pubClient || !this.subClient) return null;
    return createAdapter(this.pubClient, this.subClient, {
      key: 'wt:socketio',
      requestsTimeout: 5000,
    });
  }

  async withRoomLock<T>(roomCode: string, fn: () => Promise<T>): Promise<T> {
    if (this.mode !== 'redis' || !this.cmdClient) {
      return fn();
    }
    const lockKey = `wt:room:${roomCode.toUpperCase()}:lock`;
    const lockVal = `${process.pid}-${Math.random().toString(36).slice(2, 10)}`;
    let acquired = false;
    for (let attempt = 0; attempt < 25; attempt += 1) {
      const res = await this.cmdClient.set(lockKey, lockVal, 'PX', 3000, 'NX');
      if (res === 'OK') {
        acquired = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 15));
    }
    try {
      return await fn();
    } finally {
      if (acquired && this.cmdClient) {
        if (this.unlockSha) {
          await this.cmdClient.evalsha(this.unlockSha, 1, lockKey, lockVal).catch(() => {});
        } else {
          await this.cmdClient.del(lockKey).catch(() => {});
        }
      }
    }
  }

  async saveRoomDoc(
    roomCode: string,
    doc: Record<string, unknown>,
    publicListing: Record<string, unknown> | null
  ): Promise<void> {
    const code = roomCode.toUpperCase();
    const rawDoc = JSON.stringify(doc);
    this.memRoomDocs.set(code, rawDoc);
    if (publicListing) {
      this.memPublicRooms.set(code, JSON.stringify(publicListing));
    } else {
      this.memPublicRooms.delete(code);
    }

    if (this.mode === 'redis' && this.cmdClient) {
      try {
        await this.cmdClient.set(`wt:room:${code}:doc`, rawDoc, 'EX', 86400);
        if (publicListing) {
          await this.cmdClient.hset('wt:public_rooms', code, JSON.stringify(publicListing));
        } else {
          await this.cmdClient.hdel('wt:public_rooms', code);
        }
      } catch (err) {
        logEvent('warn', 'redis_save_room_doc_failed', {
          roomCode: code,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  async loadRoomDoc(roomCode: string): Promise<Record<string, unknown> | null> {
    const code = roomCode.toUpperCase();
    if (this.mode === 'redis' && this.cmdClient) {
      try {
        const raw = await this.cmdClient.get(`wt:room:${code}:doc`);
        if (raw) {
          this.memRoomDocs.set(code, raw);
          return JSON.parse(raw) as Record<string, unknown>;
        }
        return null;
      } catch (err) {
        logEvent('warn', 'redis_load_room_doc_failed', {
          roomCode: code,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    const localRaw = this.memRoomDocs.get(code);
    return localRaw ? (JSON.parse(localRaw) as Record<string, unknown>) : null;
  }

  async listPublicRoomsFromCluster(): Promise<Array<Record<string, unknown>> | null> {
    if (this.mode === 'redis' && this.cmdClient) {
      try {
        const all = await this.cmdClient.hgetall('wt:public_rooms');
        return Object.values(all)
          .map((raw) => {
            try {
              return JSON.parse(raw) as Record<string, unknown>;
            } catch {
              return null;
            }
          })
          .filter((x): x is Record<string, unknown> => x !== null);
      } catch {
        return null;
      }
    }
    if (this.externalBus) {
      return Array.from(this.memPublicRooms.values()).map(
        (raw) => JSON.parse(raw) as Record<string, unknown>
      );
    }
    return null;
  }

  async syncRoomMeta(roomCode: string, meta: RoomCoordinationMeta): Promise<void> {
    const code = roomCode.toUpperCase();
    this.memMeta.set(code, { ...meta });
    if (this.mode === 'redis' && this.cmdClient) {
      try {
        await this.cmdClient.hset(`wt:room:${code}:meta`, {
          maxCapacity: String(meta.maxCapacity),
          locked: meta.locked ? '1' : '0',
          waitingRoomEnabled: meta.waitingRoomEnabled ? '1' : '0',
        });
        await this.cmdClient.expire(`wt:room:${code}:meta`, 86400);
      } catch (err) {
        logEvent('warn', 'redis_sync_room_meta_failed', {
          roomCode: code,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  async tryAdmitOrWaitlist(
    roomCode: string,
    sessionKey: string,
    memberId: string,
    meta: RoomCoordinationMeta,
    options?: { bypassWaitlist?: boolean }
  ): Promise<AdmissionResult> {
    const code = roomCode.toUpperCase();
    const bypassWaitlist = Boolean(options?.bypassWaitlist);

    if (this.mode === 'redis' && this.cmdClient && this.admitSha) {
      try {
        await this.syncRoomMeta(code, meta);
        const res = (await this.cmdClient.evalsha(
          this.admitSha,
          3,
          `wt:room:${code}:meta`,
          `wt:room:${code}:members`,
          `wt:room:${code}:waiting`,
          sessionKey,
          memberId,
          String(meta.maxCapacity),
          String(Date.now()),
          bypassWaitlist ? '1' : '0'
        )) as [AdmissionOutcome, number, number, number];
        return {
          outcome: res[0],
          currentCount: Number(res[1]),
          maxCapacity: Number(res[2]),
          waitingCount: Number(res[3]),
        };
      } catch (err) {
        logEvent('warn', 'redis_admit_lua_fallback', {
          roomCode: code,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    // Atomic in-memory JS path
    const storedMeta = this.memMeta.get(code) ?? { ...meta };
    this.memMeta.set(code, storedMeta);
    const effectiveWaitingEnabled = !bypassWaitlist && storedMeta.waitingRoomEnabled;
    let members = this.memMembers.get(code);
    if (!members) {
      members = new Map();
      this.memMembers.set(code, members);
    }
    let waiting = this.memWaiting.get(code);
    if (!waiting) {
      waiting = new Map();
      this.memWaiting.set(code, waiting);
    }

    if (members.has(sessionKey)) {
      members.set(sessionKey, memberId);
      return {
        outcome: 'RECONNECTED',
        currentCount: members.size,
        maxCapacity: storedMeta.maxCapacity,
        waitingCount: waiting.size,
      };
    }

    if (storedMeta.locked) {
      return {
        outcome: 'ROOM_LOCKED',
        currentCount: members.size,
        maxCapacity: storedMeta.maxCapacity,
        waitingCount: waiting.size,
      };
    }

    if (members.size >= storedMeta.maxCapacity) {
      if (effectiveWaitingEnabled) {
        waiting.set(sessionKey, Date.now());
        return {
          outcome: 'WAITLISTED',
          currentCount: members.size,
          maxCapacity: storedMeta.maxCapacity,
          waitingCount: waiting.size,
        };
      }
      return {
        outcome: 'ROOM_FULL',
        currentCount: members.size,
        maxCapacity: storedMeta.maxCapacity,
        waitingCount: waiting.size,
      };
    }

    if (effectiveWaitingEnabled) {
      waiting.set(sessionKey, Date.now());
      return {
        outcome: 'WAITLISTED',
        currentCount: members.size,
        maxCapacity: storedMeta.maxCapacity,
        waitingCount: waiting.size,
      };
    }

    members.set(sessionKey, memberId);
    waiting.delete(sessionKey);
    return {
      outcome: 'ADMITTED',
      currentCount: members.size,
      maxCapacity: storedMeta.maxCapacity,
      waitingCount: waiting.size,
    };
  }

  async promoteFromWaitlist(
    roomCode: string,
    sessionKey: string,
    memberId: string,
    maxCapacity: number
  ): Promise<{ ok: boolean; reason?: 'ROOM_FULL' }> {
    const code = roomCode.toUpperCase();

    if (this.mode === 'redis' && this.cmdClient) {
      try {
        const count = await this.cmdClient.hlen(`wt:room:${code}:members`);
        if (count >= maxCapacity) return { ok: false, reason: 'ROOM_FULL' };
        await this.cmdClient.hdel(`wt:room:${code}:waiting`, sessionKey);
        await this.cmdClient.hset(`wt:room:${code}:members`, sessionKey, memberId);
        return { ok: true };
      } catch {
        // fall through to memory
      }
    }

    let members = this.memMembers.get(code);
    if (!members) {
      members = new Map();
      this.memMembers.set(code, members);
    }
    if (members.size >= maxCapacity && !members.has(sessionKey)) {
      return { ok: false, reason: 'ROOM_FULL' };
    }
    this.memWaiting.get(code)?.delete(sessionKey);
    members.set(sessionKey, memberId);
    return { ok: true };
  }

  async removeWaiting(roomCode: string, sessionKey: string): Promise<void> {
    const code = roomCode.toUpperCase();
    this.memWaiting.get(code)?.delete(sessionKey);
    if (this.mode === 'redis' && this.cmdClient) {
      await this.cmdClient.hdel(`wt:room:${code}:waiting`, sessionKey).catch(() => {});
    }
  }

  async releaseMemberSlot(roomCode: string, sessionKey: string): Promise<void> {
    const code = roomCode.toUpperCase();
    this.memMembers.get(code)?.delete(sessionKey);
    this.memWaiting.get(code)?.delete(sessionKey);
    if (this.mode === 'redis' && this.cmdClient) {
      await Promise.all([
        this.cmdClient.hdel(`wt:room:${code}:members`, sessionKey),
        this.cmdClient.hdel(`wt:room:${code}:waiting`, sessionKey),
      ]).catch(() => {});
    }
  }

  async deleteRoom(roomCode: string): Promise<void> {
    const code = roomCode.toUpperCase();
    this.memMeta.delete(code);
    this.memMembers.delete(code);
    this.memWaiting.delete(code);
    this.memRoomDocs.delete(code);
    this.memPublicRooms.delete(code);
    if (this.mode === 'redis' && this.cmdClient) {
      await Promise.all([
        this.cmdClient.del(
          `wt:room:${code}:meta`,
          `wt:room:${code}:members`,
          `wt:room:${code}:waiting`,
          `wt:room:${code}:state`,
          `wt:room:${code}:doc`
        ),
        this.cmdClient.hdel('wt:public_rooms', code),
      ]).catch(() => {});
    }
  }

  async cachePlaybackState(roomCode: string, state: Record<string, unknown>): Promise<void> {
    if (this.mode !== 'redis' || !this.cmdClient) return;
    const code = roomCode.toUpperCase();
    try {
      await this.cmdClient.set(`wt:room:${code}:state`, JSON.stringify(state), 'EX', 86400);
    } catch {
      // non-fatal
    }
  }

  async checkRateLimit(
    bucketKey: string,
    limit: number,
    windowMs = 1000
  ): Promise<boolean> {
    const now = Date.now();
    if (this.mode === 'redis' && this.cmdClient && this.rateLimitSha) {
      try {
        const allowed = (await this.cmdClient.evalsha(
          this.rateLimitSha,
          1,
          `wt:rl:${bucketKey}`,
          String(now),
          String(windowMs),
          String(limit),
          `${now}-${Math.random().toString(36).slice(2, 8)}`
        )) as number;
        return allowed === 1;
      } catch {
        // fall back to local sliding window
      }
    }

    const list = this.memRateWindows.get(bucketKey) ?? [];
    const cutoff = now - windowMs;
    const filtered = list.filter((ts) => ts > cutoff);
    if (filtered.length >= limit) {
      this.memRateWindows.set(bucketKey, filtered);
      return false;
    }
    filtered.push(now);
    this.memRateWindows.set(bucketKey, filtered);
    return true;
  }

  private async closeClientsOnly(): Promise<void> {
    const clients = [
      this.cmdClient,
      this.pubClient,
      this.subClient,
      this.clusterPubClient,
      this.clusterSubClient,
    ];
    this.cmdClient = null;
    this.pubClient = null;
    this.subClient = null;
    this.clusterPubClient = null;
    this.clusterSubClient = null;
    await Promise.all(
      clients.map(async (c) => {
        if (!c) return;
        try {
          await c.quit();
        } catch {
          c.disconnect();
        }
      })
    );
  }

  async close(): Promise<void> {
    const hadSharedBus = Boolean(this.externalBus?.sharedKv);
    this.externalBusUnsub?.();
    this.externalBusUnsub = null;
    this.externalBus = null;
    this.clusterHandlers.clear();
    await this.closeClientsOnly();
    if (!hadSharedBus) {
      this.memMeta.clear();
      this.memMembers.clear();
      this.memWaiting.clear();
      this.memRoomDocs.clear();
      this.memPublicRooms.clear();
    }
    this.memRateWindows.clear();
  }
}
