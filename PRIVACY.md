# Watch Together Privacy Policy

Effective Date: November 26, 2026

Watch Together is designed with data minimization and user privacy at its core.

## 1. What Data Watch Together Collects
When you join or host a Watch Together room, the extension transmits only the data strictly required to synchronize video playback and power live room collaboration:
- **Display Name**: A temporary, user-chosen display name for the current room (no accounts, passwords, or email addresses are required).
- **Active Video Metadata**: Only the active tab's video URL, video title, duration, and playback state (position, play/pause, playback rate) when you are connected to a room.
- **Room Content**: Messages, timestamped notes, doubt flags, polls, and emoji reactions you explicitly submit inside a room.

## 2. What Watch Together Does NOT Collect
- Watch Together **never** reads, scrapes, or transmits DOM content, form inputs, browsing history, cookies, or unrelated tabs.
- Watch Together **never** tracks you across websites when you are not in an active room.
- Watch Together **never** runs third-party analytics, ads, or telemetry trackers.

## 3. Data Retention & Storage
- Active room state, chat messages, notes, and flags are held temporarily for the session and cleared automatically **30 minutes after the last participant leaves** (or persisted only on your configured MongoDB instance if self-hosted).
- Local extension settings (such as your preferred display name, sync server WebSocket URL, and debug toggle) are stored locally in `chrome.storage.local` on your device.

## 4. AI Summary Processing
- When a participant requests an AI summary, only the room's shared notes, doubt flag timestamps, chat messages, and video title are sent from the sync server to the Google Gemini API.
- The Gemini API key is stored solely on the sync server and is never included in the Chrome extension bundle.

## 5. Chrome Permissions Justification
- `activeTab` & `scripting`: Used only when you explicitly click **Attach to Tab** to sync a generic HTML5 `<video>` page outside YouTube.
- `sidePanel`: Renders the Watch Together room UI alongside your video.
- `offscreen`: Maintains a reliable WebSocket connection when the Manifest V3 service worker sleeps.
- `storage`: Saves your local display name, server endpoint, and sync preferences.
- Host permission `*://*.youtube.com/*`: Enables automatic playback detection and synchronization on YouTube watch pages.

## 6. Contact
If you host your own Watch Together server, you control all room data within your own infrastructure.
