FROM node:22-alpine AS builder
WORKDIR /app

ARG VITE_EXTENSION_WS_URL=wss://watch.example.com/ws
ENV VITE_EXTENSION_WS_URL=${VITE_EXTENSION_WS_URL}
ENV EXTENSION_WS_URL=${VITE_EXTENSION_WS_URL}

COPY package*.json ./
RUN npm ci --legacy-peer-deps

COPY tsconfig.json vite.config.ts index.html server.ts metadata.json ./
COPY src ./src
COPY public ./public
COPY scripts ./scripts
COPY server ./server
COPY extension ./extension

RUN npm run build && npm run extension:build && npm run extension:validate

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000

COPY package*.json ./
RUN npm ci --omit=dev --legacy-peer-deps && npm install --no-save tsx@^4.21.0

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/extension/dist ./extension/dist
COPY --from=builder /app/extension/manifest.json ./extension/manifest.json
COPY --from=builder /app/server/src ./server/src
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/server.ts ./server.ts
COPY --from=builder /app/metadata.json ./metadata.json

RUN chown -R node:node /app
USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

CMD ["npm", "run", "start"]
