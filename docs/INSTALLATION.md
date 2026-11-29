# Watch Together — Extension Installation Guide

This guide walks you through downloading, manually installing, and configuring the **Watch Together** Chrome Extension (Manifest V3) on Google Chrome or any Chromium-based browser (Brave, Microsoft Edge, Arc, Opera).

> **Note on GitHub Distribution:**  
> Watch Together is distributed directly via **GitHub Releases** as an open-source unpacked extension. Installing from GitHub requires enabling **Developer Mode** in your browser. It does not require a Chrome Web Store account or payment.

---

## Prerequisites

- **Google Chrome** version `116` or higher (or equivalent Chromium browser supporting Manifest V3 Side Panel API).
- An internet connection to reach a deployed Watch Together sync server (or a local instance running on your network).

---

## Step-by-Step Installation

### Step 1: Download the Release Artifact
1. Navigate to the official [Watch Together GitHub Releases](https://github.com/google-ai-studio/watch-together/releases) page.
2. Under the **Assets** section of the latest release (e.g. `v1.0.0`), download:
   - `watch-together-extension-v1.0.0.zip` (or `watch-together-extension.zip`)
   - `watch-together-extension-v1.0.0.zip.sha256` (optional, for checksum verification)

### Step 2: (Optional) Verify SHA-256 Checksum
To verify the integrity of the downloaded archive before extracting:

**On macOS / Linux:**
```bash
sha256sum -c watch-together-extension-v1.0.0.zip.sha256
# Should output: watch-together-extension-v1.0.0.zip: OK
```

**On Windows (PowerShell):**
```powershell
Get-FileHash .\watch-together-extension-v1.0.0.zip -Algorithm SHA256
# Compare the output hash to the value in the .sha256 file
```

### Step 3: Extract the ZIP Archive
1. Extract the downloaded ZIP file into a permanent directory on your computer (e.g., `Documents/ChromeExtensions/WatchTogether`).
2. **Important:** Do NOT delete or move this folder after installing, as Chrome runs the extension directly from this location.
3. Verify that the extracted folder directly contains `manifest.json`, `background.js`, `sidepanel.html`, and `icons/`.

### Step 4: Load into Chrome
1. In your Chrome address bar, open:
   ```text
   chrome://extensions
   ```
2. In the top-right corner, toggle **Developer mode** to **ON**.
3. In the top-left menu that appears, click **Load unpacked**.
4. In the file picker, select the **extracted folder** (the directory containing `manifest.json`).
5. Click **Select Folder** (or **Open**).

The **Watch Together** card will appear in your extensions list with version `1.0.0` and the Watch Together icon.

---

## How to Use Watch Together

1. **Pin the Extension**:
   - Click the puzzle piece (Extensions) icon in Chrome's top toolbar.
   - Click the pin icon next to **Watch Together**.
2. **Open the Side Panel**:
   - Navigate to any video (e.g. a YouTube video or supported HTML5 stream).
   - Click the Watch Together toolbar icon to open the Side Panel directly alongside the video.
3. **Host or Join a Room**:
   - Enter your preferred **Display Name**.
   - Check the **Sync Server WebSocket URL** in settings (defaults to the configured production host).
   - Click **Create Watch Party** to generate a 6-character room code, or enter an existing 6-character code and click **Join**.
4. **Non-YouTube HTML5 Videos**:
   - If watching a custom HTML5 video page outside YouTube, click **Attach to Tab** in the Side Panel to grant on-demand permission to synchronize playback.

---

## Updating to Newer Releases

When a new version is released:
1. Download the new release ZIP from GitHub Releases.
2. Extract the files into the same directory, overwriting the previous files.
3. Go to `chrome://extensions` and click the **Reload** (circular arrow) icon on the Watch Together card.

---

## Troubleshooting & Common Questions

### "Manifest is not valid" or "Could not load manifest"
- **Cause**: Selected a parent folder or didn't extract the ZIP before loading.
- **Fix**: Ensure the ZIP is fully extracted. In the "Load unpacked" file browser, select the folder that directly contains `manifest.json`. Do not select the `.zip` file directly.

### "WebSocket connection failed / Offline"
- **Cause**: The configured sync server is unreachable, down, or blocked by a firewall.
- **Fix**:
  1. Open the **Settings** tab in the Side Panel.
  2. Verify the **Sync Server WebSocket URL**. For HTTPS deployments, the URL must start with `wss://` (e.g., `wss://watch.example.com/ws`).
  3. Ensure your server is running and accessible from your browser network.

### Video is playing but not synchronizing
- **Cause**: Content script is not attached or the video player is in an unsupported iframe.
- **Fix**:
  1. Click **Attach to Tab** in the Side Panel lobby.
  2. Refresh the video tab and re-open the Side Panel.
  3. Ensure both participants are watching the exact same video URL.

### Permissions Warning
- Watch Together requests minimal permissions:
  - `activeTab` & `scripting`: Used only when you click "Attach to Tab" on custom video pages.
  - `sidePanel`: Renders the watch lounge alongside your video.
  - `storage`: Retains your display name and sync preferences locally.
  - `alarms`: Keeps the background synchronization engine alive during playback.
  - `*://*.youtube.com/*`: Enables automatic video element detection on YouTube.
