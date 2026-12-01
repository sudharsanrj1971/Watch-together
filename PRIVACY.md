# Watch Together Privacy Policy

Effective Date: December 1, 2026

Watch Together is an open-source video synchronization extension and server built with data minimization and user privacy at its core.

## 1. What Data Watch Together Collects
When you join or host a Watch Together room, the extension transmits only the data strictly required to synchronize video playback and power live room collaboration:
- **Display Name**: A temporary, user-chosen display name for the current room (no user accounts, passwords, or email addresses are required).
- **Active Video Metadata**: Only the active tab's video URL, video title, duration, and playback state (position, play/pause, playback rate) when you are connected to a room.
- **Room Content**: Messages, timestamped notes, doubt flags, and emoji reactions you explicitly submit inside a room.

## 2. What Watch Together Does NOT Collect
- Watch Together **never** reads, scrapes, or transmits DOM content, form inputs, browsing history, cookies, or unrelated tabs.
- Watch Together **never** tracks you across websites when you are not in an active room.
- Watch Together **never** runs third-party analytics, advertisements, or telemetry trackers.

## 3. Data Retention & Storage
- Active room state, chat messages, notes, and flags are held temporarily in server memory and cleared automatically **30 minutes after the last participant leaves** (or persisted only on your configured MongoDB instance if self-hosted).
- Local extension settings (such as your preferred display name, sync server WebSocket URL, and debug toggle) and session recovery tokens are stored locally in `chrome.storage.local` on your device.

## 4. AI Summary Processing
- When a participant requests an AI summary, only the room's shared notes, doubt flag timestamps, chat messages, and video title are sent from the sync server to the Google Gemini API.
- The Gemini API key is stored solely on the sync server and is never included in the browser extension bundle.

## 5. Browser Extension Permissions Justification
Every permission requested by the Watch Together browser extension serves a specific, minimal function:
- `activeTab`: Grants temporary access to the active tab to discover video elements when you click "Attach to Tab".
- `storage`: Saves your display name, server WebSocket endpoint, and sync preferences locally on your device.
- `sidePanel`: Renders the Watch Together control room, chat, and notes UI docked alongside your video in Edge and Chrome.
- `scripting`: Injects the playback sync listener into non-YouTube HTML5 video tabs only when you explicitly click "Attach to Tab".
- `alarms`: Triggers a periodic background heartbeat to keep the WebSocket synchronization connection stable during long playback sessions.
- `*://*.youtube.com/*` (Host Permission): Enables automatic playback state detection and synchronization on YouTube watch pages.
- `http://*/*` & `https://*/*` (Optional Host Permissions): Requested on-demand per site only when you click "Attach to Tab" to sync video on other web pages; never requested automatically upon installation.

### Optional Host Permissions (`http://*/*` and `https://*/*`) Reviewer Disclosure
- **Scope & Purpose**: The extension supports synchronizing HTML5 video players on arbitrary third-party web domains (such as video lectures, educational platforms, and open-web video hosts).
- **Strict User-Gesture Binding**: These broad permissions are **NEVER** requested at install time or extension load time. They are requested exclusively inside an interactive click handler (`chrome.permissions.request`) triggered by the user clicking the "Attach to Tab" button in the side panel.
- **Data Minimization & Graceful Degradation**: Permission is requested only for the specific origin of the active tab (`${origin}/*`). If the user declines the permission prompt, the extension catches the rejection, informs the user with an in-UI notice ("Permission to access this website was declined"), and takes no further action.

## 6. Contact & Source Code
Watch Together is open source and licensed under the MIT License. You can inspect the complete source code or host your own server:
https://github.com/sudharsanrj1971/Watch-together
