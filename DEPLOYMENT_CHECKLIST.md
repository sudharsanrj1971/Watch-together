# Deployment Checklist — Watch Together

**Status**: READY FOR DEPLOYMENT

## Production Deployment Steps
1. **Environment Configuration**: Copy `.env.example` to `.env` and set secure `AUTH_SECRET` (>= 32 chars), `CWS_EXTENSION_ID`, `APP_URL`, and `GEMINI_API_KEY`.
2. **Docker Build & Run**:
   ```bash
   docker build -t watch-together-server .
   docker run -d --name watch-together -p 3000:3000 --env-file .env watch-together-server
   ```
3. **Docker Compose Stack (Multi-Instance Redis + Mongo + Nginx)**:
   ```bash
   cd deploy
   docker compose up -d --build
   ```
4. **Nginx Reverse Proxy**: Uses `deploy/nginx.conf` with TLS templates, WebSocket upgrade support (`/ws`, `/socket.io/`), and restricted `/metrics`.
5. **Chrome Extension Distribution**: Packaged zip artifact generated in `extension/release/` via `npm run extension:package`.
