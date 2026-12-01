# Watch Together

Watch Together is an open-source real-time video synchronization platform and Chrome/Edge Extension (Manifest V3) built for ultra-low latency playback alignment across YouTube and HTML5 video sources.

---

## Project Structure

- `extension/`: The Manifest V3 browser extension (React 19, TypeScript, Tailwind CSS). Connects to the sync server via WebSocket, attaches to video elements, and provides the side panel interface.
- `server/`: The standalone sync server implementation (`server/src/index.ts` running on port 8080) with Redis cluster bus and WebSocket sync engine.
- `src/`: The React web application frontend (React 19, Vite, Tailwind CSS).
- `server.ts`: The root production full-stack server running on port 3000 with `/ws`. It serves the React web UI, Express REST APIs, Socket.IO endpoints, and the WebSocket bridge for the extension.

> **Server Architecture Note**: 
> - **Root `server.ts` (Port 3000)** is the **production full-stack server**: it serves the web app, API endpoints, and the WebSocket bridge (`/ws`) that extensions and web clients connect to.
> - **`server/src/index.ts` (Port 8080)** is the **standalone sync-only server** used in containerized or dedicated sync backend deployments.

---

## For Users: Install from GitHub Releases

1. Go to [GitHub Releases](https://github.com/sudharsanrj1971/Watch-together/releases) and download the latest `watch-together-extension-v<version>.zip`.
2. Unzip the downloaded archive to a folder on your computer that you will keep.
3. Open your browser extension management page:
   - **Chrome, Brave, Opera**: Navigate to `chrome://extensions`
   - **Microsoft Edge**: Navigate to `edge://extensions`
4. Enable **Developer mode** using the toggle switch (top right on Chrome/Brave, bottom left on Edge).
5. Click the **Load unpacked** button and select the unzipped folder (the folder containing `manifest.json`).
6. Pin the **Watch Together** extension icon to your browser toolbar for easy access.

### Permissions & Video Sites
- **YouTube**: The extension attaches automatically (`*://*.youtube.com/*` is pre-configured).
- **Supported HTML5 Video Pages**: The first time you click **"Attach to Tab"** on a non-YouTube video page, your browser will prompt for permission to access that site (utilizing Manifest V3 `optional_host_permissions`).

---

## Building the Extension from Source

You can build the extension directly from the `extension/` directory or from the project root:

### From the Extension Directory:
```bash
cd extension
npm install
npm run build
```
This compiles the extension into `extension/dist/`.

### Packaging for Microsoft Edge Add-ons Store & Production Releases:
Production releases enforce secure WebSocket connections (`wss://`). The build will automatically fail if `VITE_EXTENSION_WS_URL` is omitted or does not use `wss://`.

```bash
# Set your deployed production sync endpoint and package the release ZIP:
VITE_EXTENSION_WS_URL=wss://your-domain.example.com/ws npm run extension:zip
```

The resulting package is written to:
`extension/release/watch-together-extension-v<version>.zip`

The ZIP archive contains `manifest.json` at the root level and is ready for direct upload to **Microsoft Partner Center (Edge Add-ons)** or Chrome Web Store.

### Loading the Unpacked Extension in Chrome or Edge:
1. Open `chrome://extensions` (Chrome/Brave) or `edge://extensions` (Edge).
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select the `extension/dist` folder.

---

## Running the Servers

### Full-Stack Server (Port 3000 - Web UI + API + WebSocket Bridge)
```bash
# Development (with Vite middleware)
npm run dev

# Production
npm run build
npm start
```

### Standalone Sync Server (Port 8080)
```bash
cd server
npm install
npm run dev
```

---

## Testing & Quality Assurance

Run the test suites and linter across all workspaces:

```bash
# Run unit and integration tests (server and extension)
npm test

# Run TypeScript compiler checks and linting
npm run lint
```

---

## License

This project is licensed under the [MIT License](./LICENSE).
