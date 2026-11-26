# Watch Together — Production Deployment Guide

Watch Together uses a horizontally scalable Node.js + Socket.IO + Express backend designed for **100+ concurrent participants per room** (with a tested path to 500–1,000 participants per room when paired with Redis, MongoDB, and a LiveKit SFU).

> **Video Traffic Note:** Video streams (HTML5 MP4/HLS streams, YouTube embeds, or user-selected local media) are loaded directly by each participant's browser/player. The synchronization server only relays compact state/timestamp deltas, chat, reactions, polls, and signaling messages.

---

## 1. Architecture Components

1. **Application Nodes (`server.ts` / `server/src/index.ts`)**
   - Serves the Socket.IO real-time hub (`/socket.io`), raw WebSocket bridge (`/ws` for the MV3 Chrome Extension offscreen worker), REST endpoints (`/api/rooms/*`), and health/telemetry routes (`/health`, `/ready`, `/metrics`).
   - Uses `perMessageDeflate: false` and `socket.setNoDelay(true)` to minimize tail latency during synchronized playback and 120 ms drag-seek updates.
2. **Redis (`REDIS_URL`)**
   - Enables `@socket.io/redis-adapter` for cross-instance room broadcasts.
   - Executes atomic Lua scripts for room capacity enforcement (`ROOM_FULL`), waiting-room queueing, duplicate session reconnection, and sliding-window rate limiting.
   - Falls back cleanly to single-node in-memory coordination when `REDIS_URL` is unset.
3. **MongoDB (`MONGODB_URI`)**
   - Persists room metadata, playback state, queue items, and cursor-paginated chat history (`GET /api/rooms/:code/messages`).
   - Falls back cleanly to bounded in-memory storage when `MONGODB_URI` is unset.
4. **LiveKit SFU (`LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`)**
   - Provides scalable SFU voice/video rooms via `POST /api/rooms/:code/voice-token` for large parties (100+ participants).
   - When unset, voice/video automatically uses P2P WebRTC capped safely at 6 mesh peers.
5. **Nginx Reverse Proxy (`deploy/nginx.conf`)**
   - Sticky IP-hash upstream balancing across app replicas (`app1`, `app2`), WebSocket `Upgrade` headers for `/socket.io/` and `/ws`, and `3600s` read/send timeouts.

---

## 2. Environment Variables

Copy `.env.example` to `.env` (or inject via secret manager in production) and configure:

| Variable | Required in Prod | Description |
| --- | --- | --- |
| `PORT` | No (default `3000` / `8080`) | HTTP + Socket.IO listening port |
| `AUTH_SECRET` | **Yes** | Random 32+ byte secret used for HMAC-SHA256 session & invite tokens |
| `ALLOWED_ORIGINS` | **Yes** | Comma-separated web origins allowed for CORS & Socket.IO |
| `APP_URL` | Recommended | Canonical public HTTPS origin of the app |
| `REDIS_URL` | Required for multi-node | Redis connection string (e.g. `redis://redis:6379`) |
| `MONGODB_URI` | Recommended | MongoDB connection string (e.g. `mongodb://mongo:27017`) |
| `MONGODB_DB_NAME` | No (default `watch_together`) | MongoDB database name |
| `DEFAULT_ROOM_CAPACITY` | No (default `100`) | Default max participants per room |
| `MAX_ROOM_CAPACITY` | No (default `1000`) | Hard ceiling for configurable room capacity |
| `MAX_MESSAGES_PER_SECOND` | No (default `25`) | Per-socket sliding-window rate limit |
| `LIVEKIT_URL` | For 7+ voice/video peers | LiveKit server WebSocket URL (`wss://...`) |
| `LIVEKIT_API_KEY` | For LiveKit | LiveKit API key (server-side only) |
| `LIVEKIT_API_SECRET` | For LiveKit | LiveKit API secret (server-side only) |
| `GEMINI_API_KEY` | Optional | Enables server-side room summary generation |

---

## 3. Option A — Multi-Replica Docker Compose (Recommended)

`deploy/docker-compose.yml` provisions Redis 7, MongoDB 7, two Watch Together application replicas (`app1`, `app2`), and Nginx sticky load balancing.

```bash
export AUTH_SECRET="$(openssl rand -hex 32)"
export ALLOWED_ORIGINS="https://watch.example.com"
export APP_URL="https://watch.example.com"

docker compose -f deploy/docker-compose.yml up -d
```

To enable TLS on port `443`, mount your certificate chain into the `nginx` service and uncomment the HTTPS `server` block inside `deploy/nginx.conf`.

---

## 4. Option B — PM2 Process Manager (Single VM or Multi-Core Cluster)

```bash
# Build frontend & standalone server
npm ci && npm run build
npm --prefix server ci && npm --prefix server run build

# Start with PM2 (automatically switches to cluster mode when REDIS_URL is set)
cd server
mkdir -p logs
pm2 start ecosystem.config.js
pm2 save
```

> Never run `instances: 'max'` without `REDIS_URL` set, otherwise Socket.IO room broadcasts and room state will not cross worker processes. `server/ecosystem.config.js` enforces `fork` (1 instance) automatically unless `REDIS_URL` is non-empty.

---

## 5. Health, Readiness & Observability

- `GET /health` — Live uptime, active rooms, participant counts, and datastore connection modes (`redis`, `mongodb`, `sfu`).
- `GET /ready` — Waits for Redis/Mongo initialization before signaling readiness to load balancers.
- `GET /metrics` — JSON telemetry snapshot (`activeRooms`, `totalParticipants`, `driftP95Ms`, `socketIoConnections`, `redisLatencyMs`).
- `GET /metrics?format=prometheus` — Prometheus text exposition format (`0.0.4`). Restrict `/metrics` to private subnets in `deploy/nginx.conf`.
