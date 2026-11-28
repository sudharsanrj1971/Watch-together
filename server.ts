import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { logEvent } from './server/src/logger.js';
import { attachStudySyncBackend } from './server/src/serverCore.js';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

async function start() {
  const app = express();
  const server = http.createServer(app);

  // Attach StudySync Express API routes (/health, /api/rooms/:code/summary)
  // and raw WebSocket sync server on /ws so it never collides with Vite dev HMR.
  const { cleanup } = attachStudySyncBackend(app, server, {
    wsPath: '/ws',
    allowSameHostOrigin: true,
  });

  let vite: Awaited<ReturnType<typeof createViteServer>> | null = null;

  if (!isProd) {
    vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: {
          server,
          path: '/__vite_hmr',
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(import.meta.dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req, res, next) => {
        if (
          req.path.startsWith('/api/') ||
          req.path === '/ws' ||
          req.path.startsWith('/socket.io')
        ) {
          next();
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      logEvent('error', 'missing_production_dist', { distDir });
    }
  }

  server.listen(PORT, '0.0.0.0', () => {
    logEvent('info', 'studysync_fullstack_listening', {
      port: PORT,
      mode: isProd ? 'production' : 'development',
      wsPath: '/ws',
    });
  });

  const shutdown = () => {
    cleanup();
    void vite?.close().catch(() => {});
    server.close(() => process.exit(0));
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

start().catch((err) => {
  console.error('Failed to start StudySync server:', err);
  process.exit(1);
});
