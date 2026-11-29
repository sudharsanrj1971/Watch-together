# Watch Together — Troubleshooting Guide

This document lists common operational issues, diagnostic steps, and resolutions for both Chrome Extension users and self-hosted server administrators.

---

## 1. Extension Troubleshooting (Client Side)

### A. Extension fails to load in `chrome://extensions`
- **Symptom:** Chrome shows `Manifest file is missing or unreadable` or `Could not load extension from '...'`.
- **Root Cause:** Attempting to load the `.zip` archive directly, or selecting a nested folder.
- **Resolution:**
  1. Extract the downloaded `.zip` completely to a permanent folder.
  2. Open the folder and verify `manifest.json` is located directly inside (not inside another subfolder).
  3. In `chrome://extensions`, click **Load unpacked** and select that exact folder.

### B. Status Bar shows "Offline" / Red Connection State
- **Symptom:** The top status pill displays `Offline` and sync commands do not transmit.
- **Root Cause:** Incompatible WebSocket protocol, incorrect server URL, or reverse proxy TLS configuration.
- **Resolution:**
  1. If your site runs on HTTPS (`https://...`), the WebSocket URL must use the secure protocol (`wss://...`). Chrome blocks unencrypted `ws://` connections from HTTPS origins.
  2. In the Side Panel, navigate to **Settings** and ensure the **Sync Server WebSocket URL** includes the `/ws` path (e.g. `wss://sync.example.com/ws`).
  3. Verify that the server's Nginx/reverse proxy properly proxies WebSocket upgrade requests (`proxy_set_header Upgrade $http_upgrade; proxy_set_header Connection $connection_upgrade;`).

### C. Playback Drifts or Constantly "Adjusting"
- **Symptom:** Yellow or Red sync indicator oscillates, playback speeds up/slows down noticeably.
- **Root Cause:** Extreme network latency (>300ms RTT) or video player buffering.
- **Resolution:**
  1. Check your network connection. NTP clock calibration requires stable ping exchanges.
  2. In the Side Panel Settings, enable **Wait for everyone**. This automatically pauses playback if any participant falls behind due to network buffering, then resumes in unison.
  3. Click the **Resync** button in the Side Panel header to manually realign playheads to the authoritative server clock.

### D. "Cannot capture video frame" / Snap Button Error
- **Symptom:** An alert indicates the video host blocks frame capture (CORS).
- **Root Cause:** Browsers enforce cross-origin security rules that taint the HTML5 `<canvas>` element if a third-party video host lacks `crossorigin="anonymous"` headers.
- **Resolution:** Frame snapping is fully supported on YouTube and direct same-origin MP4 streams. On protected third-party hosts, notes can still be created with exact timestamps, though the image preview will be omitted.

---

## 2. Server & Backend Troubleshooting

### A. Multi-Instance Sync Not Working Across Replicas
- **Symptom:** Participants connected to Node 1 do not see playback mutations made by participants on Node 2.
- **Root Cause:** Redis Pub/Sub cluster bus is not connected, or `REDIS_URL` is omitted.
- **Resolution:**
  1. Verify `REDIS_URL` is configured in `.env` (e.g., `REDIS_URL=redis://redis:6379`).
  2. Inspect server logs for `{"event":"redis_cluster_connected","channel":"wt:cluster:bus"}`.
  3. Test Redis connectivity: `redis-cli ping` should return `PONG`.

### B. HTTP 429 "Too Many Requests"
- **Symptom:** API calls return HTTP 429.
- **Root Cause:** Sliding-window rate limiter triggered by excessive polling or high message frequency.
- **Resolution:**
  1. The default rate limit is 120 API requests per minute per IP.
  2. If running behind Nginx or Cloud Run, ensure the reverse proxy forwards `X-Forwarded-For` so all clients are not pooled under the proxy's IP.
  3. In `deploy/nginx.conf`, verify `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` is active.

### C. Bearer Authentication Failures (HTTP 401 / 403)
- **Symptom:** `/api/rooms/:code/messages` or summary generation returns 401 or 403.
- **Root Cause:** Missing or expired bearer session token, or weak `AUTH_SECRET` in production.
- **Resolution:**
  1. In production (`NODE_ENV=production`), `AUTH_SECRET` must be at least 32 characters long.
  2. REST requests must include the `Authorization: Bearer <sessionToken>` header issued during the room join handshake.
