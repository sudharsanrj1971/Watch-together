import 'dotenv/config';
import http from 'node:http';
import express from 'express';
import { logEvent } from './logger.js';
import { attachStudySyncBackend } from './serverCore.js';

const PORT = Number(process.env.PORT) || 8080;

const app = express();
const server = http.createServer(app);
const { cleanup } = attachStudySyncBackend(app, server, { allowSameHostOrigin: true });

server.listen(PORT, () => {
  logEvent('info', 'server_listening', {
    port: PORT,
    perMessageDeflate: false,
    tcpNoDelay: true,
  });
});

function shutdown() {
  cleanup();
  server.close(() => process.exit(0));
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
