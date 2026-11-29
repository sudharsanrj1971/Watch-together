# Watch Together — Security Policy

**Product:** Watch Together (Chrome Extension & Real-Time Sync Backend)  
**Status:** Active Security Maintenance  

---

## 1. Security Architecture & Controls

Watch Together implements defense-in-depth protections across its frontend, Chrome Extension, and backend sync services:

### A. Authentication & Session Security
- **HMAC-SHA256 Token Signing**: All participant session tokens and invite links are cryptographically signed and verified using an HMAC-SHA256 secret key.
- **Production Secret Validation**: In production (`NODE_ENV=production`), the backend strictly enforces an `AUTH_SECRET` of at least 32 characters, preventing deployment with weak or default keys.
- **Role-Based Access Control (RBAC)**: Enforces three distinct permission tiers (Host, Moderator, Participant) on video playback mutations, host transfers, party modes, polls, and room closure.
- **Bearer Token Verification**: REST endpoints (`/api/rooms/:code/messages`, `/api/rooms/:code/summary`) require valid Bearer session tokens matching active room membership.

### B. Network & Origin Validation
- **CORS & WebSocket Origin Checker**: The backend strictly validates incoming origins against explicit allowed origins (`ALLOWED_ORIGINS`, `APP_URL`) and authorized Chrome extension IDs (`ALLOWED_EXTENSION_IDS`, `CWS_EXTENSION_ID`). Wildcard origins (`*` or `chrome-extension://*`) are rejected in production.
- **WebSocket Protocol Isolation**: The real-time raw WebSocket bridge (`/ws`) operates independently of HTTP routes and Vite dev HMR paths, avoiding cross-protocol request hijacking.

### C. Rate Limiting & DoS Mitigation
- **Sliding-Window IP Rate Limiter**: All `/api/*` REST endpoints enforce an in-memory sliding-window rate limit (120 requests/min per IP, returning HTTP 429).
- **Socket Message Throttling**: Real-time WebSocket and Socket.IO connections enforce per-connection message rate limits (default: 25 messages/second) to prevent event flooding.
- **AI Summary Quota**: AI summary generation is rate-limited to 5 requests per room per hour.

### D. Input Validation & SSRF Prevention
- **Strict URL Validation**: Video URLs and web endpoints are parsed and validated using Zod schemas. Embedded user credentials (`user:pass@host`), cloud metadata IP addresses (`169.254.169.254`), loopbacks, and private RFC1918 subnets are blocked in production.
- **Content Sanitization**: Chat messages, shared notes, and exported Markdown files are sanitized to escape raw HTML and prevent stored XSS attacks.

---

## 2. Reporting a Security Vulnerability

If you discover a security vulnerability in Watch Together, please report it responsibly:

1. **Do NOT open a public GitHub issue.**
2. Send an email to the security contacts listed in the repository (or open a **Private Vulnerability Report** via GitHub's Security Advisory tab).
3. Include detailed steps to reproduce the issue, proof of concept, and affected versions.
4. We acknowledge receipt within **48 hours** and aim to provide a remediation patch within **7 business days**.

---

## 3. Best Practices for Self-Hosters

- Always configure a high-entropy `AUTH_SECRET` (`openssl rand -hex 32`).
- Deploy behind a reverse proxy (e.g. Nginx or Cloudflare) with modern TLS (TLS 1.2 / 1.3) and HTTP Strict Transport Security (HSTS).
- Restrict access to `/metrics` to private monitoring networks.
- Keep container images updated to the latest stable versions.
