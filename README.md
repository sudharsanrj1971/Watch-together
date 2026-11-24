# StudySync

Low-latency synced video watching Chrome Extension (Manifest V3) and Node.js WebSocket server built for **Study Together** sessions: NTP clock synchronization, scheduled starts, continuous drift correction, shared timestamped notes, doubt flag heatmaps, chat reactions, Markdown export, and server-side Gemini AI summaries.

## Project Structure

- `extension/` — Chrome Extension (Manifest V3, TypeScript, React, Tailwind CSS, Vite multi-entry build, Side Panel + Offscreen Document + Content Script)
- `server/` — Node.js + TypeScript sync server (`ws` raw WebSocket with `perMessageDeflate: false` + `TCP_NODELAY`, Express `/health`, Zod validation, Gemini AI summary endpoint, Dockerfile, PM2 config)
- `PRIVACY.md` — Extension privacy policy

---

## 1. Local Setup

### Prerequisites
- Node.js `>= 22.6` (supports `--experimental-strip-types` for tests) and npm `>= 10`
- Google Chrome `>= 116` (for Side Panel & Offscreen Document APIs)

### Start the Sync Server
```bash
cd server
cp .env.example .env
# Edit .env and set GEMINI_API_KEY
npm install
npm run dev
```
The WebSocket + HTTP server listens on `ws://localhost:8080` and exposes `GET /health`.

### Build the Chrome Extension
```bash
cd extension
npm install
npm run build
```
This outputs the unpacked Manifest V3 extension into `extension/dist/`.

### Load the Unpacked Extension in Chrome
1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select `extension/dist`.
4. Open a YouTube lecture (or any HTML5 `<video>` page), click the **StudySync** toolbar icon to open the Side Panel, enter your display name, and click **Create Study Room** (or enter a 6-character code to join).
5. On non-YouTube HTML5 `<video>` pages, click **Attach to Tab** in the Side Panel lobby to inject the content script onto the active tab on demand.

### Run Unit Tests
```bash
# Extension clock-offset & drift-correction unit tests
cd extension && npm test

# Server protocol & sanitization unit tests
cd ../server && npm test
```

---

## 2. Deployment (Azure VM — Central India)

### Option A: Docker
```bash
cd server
docker build -t studysync-server .
docker run -d \
  --name studysync \
  --restart unless-stopped \
  -p 8080:8080 \
  -e GEMINI_API_KEY="your_key_here" \
  -e ALLOWED_ORIGINS="chrome-extension://YOUR_EXTENSION_ID" \
  studysync-server
```

### Option B: PM2 on Ubuntu Azure VM
```bash
cd server
npm ci
npm run build
mkdir -p logs
cp .env.example .env
# Add GEMINI_API_KEY to .env
pm2 start ecosystem.config.js
pm2 save
```
Put Nginx or Caddy in front with TLS (`wss://sync.yourdomain.com`) and WebSocket upgrade headers (`proxy_http_version 1.1`, `Upgrade`, `Connection "upgrade"`, `proxy_read_timeout 3600s`).

---

## 3. Sync Verification & Test Plan

Target metrics:
- **Median drift**: `< 80ms`
- **95th percentile drift**: `< 200ms`
- **Command-to-apply latency**: `< 150ms` on typical networks

### Two-Profile Throttled Sync Test
1. Start the local server (`cd server && npm run dev`).
2. Load `extension/dist` into **two separate Chrome profiles** (Profile A = Host, Profile B = Guest).
3. Open the **same 10+ minute YouTube lecture** in both profiles and open the StudySync Side Panel on both.
4. In Profile B, open DevTools (`F12`) → **Network** tab → set throttling preset to a custom profile with **150ms latency** (or Slow 3G / custom 150ms RTT).
5. Enable **Debug sync logging** in StudySync Settings on both profiles so NTP calibration, drift samples, and `executeAt` timings log to DevTools Console.
6. **Join & Calibration Check**:
   - Profile A creates a room (`Create Study Room`).
   - Profile B joins with the 6-character code.
   - Verify Status Bar transitions from `Calibrating` → `Synced` after 8 NTP rounds (~350ms), and Profile B reports `RTT ~150–300ms` with stable `Off` (clock offset).
7. **Scheduled Play / Seek Alignment**:
   - Profile A hits Play and seeks to `02:30`.
   - Confirm server computes `executeAt = serverNow + clamp(maxRtt/2 + 30, 120, 400)` and both players begin playing within `< 80ms` of each other.
8. **Continuous Drift & Hysteresis Check**:
   - Watch for 2 minutes; artificially nudge Profile B (`document.querySelector('video').currentTime += 0.4` in DevTools console).
   - Confirm within 1 second `decideDriftCorrection` triggers smooth rate adjustment (`0.96x`), brings drift below `30ms`, and restores `1.0x` without oscillating.
   - Nudge Profile B by `+2.0s` (`> 1500ms`) and confirm an immediate `hard_seek` snaps it back within `< 80ms`.
9. **Buffering Wait-for-Everyone Check**:
   - Throttle Profile B temporarily to Offline for 3 seconds while playing until it emits `waiting`.
   - Confirm Profile A pauses automatically (`Wait for everyone` enabled), then both resume simultaneously via scheduled start once Profile B buffers back to `playing`.
10. **Study Features & AI Summary Check**:
    - Add 3 shared timestamped notes, click **I'm confused here** 3 times around `02:35`, send chat messages with reactions, click **Generate Summary**, and click **Export .md** to verify clean Markdown output.
