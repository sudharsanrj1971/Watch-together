# Watch Together — 100+ Concurrent Participant Scaling Architecture

## 1. System Overview & Separated Concerns

Watch Together uses a distributed client-playback architecture: participants load media directly from the original video provider (HTML5 MP4, YouTube IFrame, or local file), while the backend coordinates room state, clock-synchronized playback anchors, chat, polls, games, presence, and optional voice/video signaling.

The backend is separated into seven independent modules under `server/src/`:

1. **Authentication & RBAC (`auth.ts`)**: HMAC-SHA256 signed participant session tokens and room invite tokens (`AUTH_SECRET`), duplicate-session tracking, and 3-tier roles (`host`, `moderator`, `participant`).
2. **Distributed Coordination (`store/redisStore.ts`)**: `ioredis` Pub/Sub + `@socket.io/redis-adapter`, atomic Lua room admission (`INCR`/`SCARD` vs `maxCapacity` + waiting room), distributed sliding-window rate limiting, and presence TTLs. Falls back seamlessly to an in-process atomic coordinator when `REDIS_URL` is unset.
3. **Persistence (`store/mongoStore.ts`)**: Official MongoDB driver connection pool with compound indexes on `rooms`, `chat_messages`, `playlists`, and `sessions`. Playback state persists via debounced write-behind (2,000ms coalescing) so sync ticks never block on database writes. Falls back to bounded in-memory storage when `MONGODB_URI` is unset.
4. **Real-Time Sync & Room State (`rooms.ts`, `protocol.ts`)**: Versioned, server-authoritative `PlaybackState` (`anchorPosition`, `anchorServerTime`, `paused`, `playbackRate`, `version`), identical-command deduplication, NTP clock calibration (`ping`/`pong`), and delta-based member presence broadcasts (O(N) instead of O(N²)).
5. **Transport Gateway (`serverCore.ts`)**: Socket.IO server (`/socket.io`) with `perMessageDeflate: false`, `maxHttpBufferSize: 32KB`, origin allowlisting, and a compatibility bridge on `/ws` for the MV3 browser extension.
6. **Voice & Video SFU (`sfu.ts`)**: LiveKit SFU token generation (`LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`) with selective subscription limits (max 12 visible tiles, active-speaker priority). When no SFU is configured, P2P mesh is strictly capped at 6 peers (`MAX_P2P_MESH_PARTICIPANTS = 6`) to prevent an O(N²) connection explosion (4,950 peer connections at 100 users).
7. **Observability (`metrics.ts`)**: Real-time `/health`, `/ready`, and `/metrics` endpoints tracking room counts, occupancy, event delivery p50/p95/p99 latency, throughput/sec, reconnect rates, Redis/MongoDB RTT, and CPU/memory.

---

## 2. Socket.IO Event Schema (`v1`)

### Client -> Server
- Room & Session: `join`, `leave`, `waiting_admit`, `waiting_reject`, `role_update`, `host_transfer`, `mute_member`, `remove_member`, `end_room`, `update_settings`
- Playback Sync: `PLAY` (`play`), `PAUSE` (`pause`), `SEEK` (`seek`), `SPEED_CHANGE` (`rate`), `resync`, `buffering`, `update_video`, `queue_*`
- Clock & Telemetry: `ping`, `sync_telemetry`
- Social & Interactive: `CHAT_MESSAGE` (`chat`), `EMOJI_REACTION` (`chat_react`, `player_react`), `typing_status`, `voice_state`, `rtc_signal`, `poll_*`, `game_action`, `party_mode_update`

### Server -> Client (Targeted to `io.to(roomCode)`)
- Room Lifecycle: `ROOM_CREATED`, `SYNC_STATE` (`state_snapshot`), `ROOM_LOCKED`, `ROOM_FULL`, `HOST_CHANGED` (`host_transfer`), `room_ended`, `settings_update`
- Waiting Room: `WAITING_ROOM_ENTER`, `WAITING_ROOM_UPDATE`, `WAITING_ROOM_ADMITTED`, `WAITING_ROOM_REJECTED`
- Delta Presence (O(N) bytes): `USER_JOINED`, `USER_LEFT`, `USER_RECONNECTED`, `PRESENCE_UPDATE`, `ROLE_UPDATED`
- Playback Sync: `PLAY` (`play`), `PAUSE` (`pause`), `SEEK` (`seek`), `SPEED_CHANGE` (`rate`), `buffering`, `video_update`, `queue_update`
- Social: `CHAT_MESSAGE` (`chat`), `EMOJI_REACTION` (`chat_react`, `player_react`), `POLL_UPDATE` (`party_update`), `typing_status`, `celebration`, `rtc_signal`

*(Both canonical uppercase events and compact legacy event types are emitted/accepted consistently so web clients, Socket.IO load tests, and MV3 extension clients remain 100% compatible.)*

---

## 3. Redis Data Structures & Atomic Lua Admission

- `wt:room:{code}:meta` (Hash): `maxCapacity`, `locked`, `waitingRoomEnabled`, `hostId`, `version`
- `wt:room:{code}:members` (Hash): `sessionKey -> memberId` (atomic capacity + duplicate session lookup)
- `wt:room:{code}:waiting` (List/Hash): FIFO waiting room entries when `waitingRoomEnabled=true` or room is full with waitlist
- `wt:room:{code}:state` (Hash): cached authoritative playback state (`anchorPosition`, `anchorServerTime`, `paused`, `playbackRate`, `version`)
- `wt:rl:{socketId}:{window}` (Sorted Set): sliding-window rate limiter (`MAX_MESSAGES_PER_SECOND`)

Atomic Lua script executes on join:
1. Check if `sessionKey` is already a member (allow instant reconnect without consuming an extra slot).
2. Check `locked` flag (reject non-resuming join with `ROOM_LOCKED`).
3. Check `HLEN members >= maxCapacity`:
   - If `waitingRoomEnabled`: enqueue in `waiting` and return `WAITLISTED`.
   - Else return `ROOM_FULL`.
4. Otherwise insert `sessionKey -> memberId` atomically and return `ADMITTED`.

---

## 4. MongoDB Collections & Indexes

- `rooms`: `{ roomCode: 1 }` (unique), `{ isPublic: 1, updatedAt: -1 }`, `{ lastEmptyAt: 1 }`
- `chat_messages`: `{ roomCode: 1, createdAt: -1 }` — powers cursor pagination `GET /api/rooms/:code/messages?before=<ts>&limit=50`
- `playlists`: `{ roomCode: 1 }` (unique)
- `sessions`: `{ tokenHash: 1 }` (unique), `{ expiresAt: 1 }` (TTL auto-expire)

---

## 5. Scaling Path: 100 -> 500 -> 1,000+ Concurrent Participants per Room

| Tier | Target Concurrency | Architecture Changes Required |
|---|---|---|
| **Tier 1 (Implemented)** | **100 / room** | Socket.IO + `@socket.io/redis-adapter`, atomic Lua capacity, O(N) delta presence, virtualized participant list, paginated chat, SFU token endpoint + P2P 6-peer cap, debounced MongoDB persistence. |
| **Tier 2** | **500 / room** | Sticky load balancing (Nginx `ip_hash` / ALB cookies) across 2–4 Node.js processes, dedicated Redis Cluster primary + read replica, LiveKit SFU cluster with simulcast (`dynacast: true`), `PRESENCE_UPDATE` 250ms batch coalescer, and chat fanout batching (50ms micro-batches). |
| **Tier 3** | **1,000+ / room** | Regional edge Socket.IO gateways subscribing to Redis Streams / NATS JetStream shard per `roomCode`, read-only viewer tier (no `typing_status` / presence fanout for passive viewers), CDN-cached initial room snapshot for thundering-herd join protection, and dedicated LiveKit SFU nodes per region. |
