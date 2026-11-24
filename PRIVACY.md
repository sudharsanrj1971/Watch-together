# StudySync Privacy Policy

Effective Date: November 22, 2026

StudySync is designed with data minimization and student privacy at its core.

## 1. What Data StudySync Collects
When you join or host a StudySync room, the extension transmits only the data strictly required to synchronize video playback and power study collaboration:
- **Display Name**: A temporary, user-chosen display name for the current room (no accounts, passwords, or email addresses are required).
- **Active Video Metadata**: Only the active tab's video URL, video title, duration, and playback state (position, play/pause, playback rate) when you are connected to a room.
- **Study Content**: Messages, timestamped notes, doubt flags, and emoji reactions you explicitly submit inside a room.

## 2. What Data StudySync Does NOT Collect
- StudySync **never** reads, scrapes, or transmits DOM content, form inputs, browsing history, cookies, or unrelated tabs.
- StudySync **never** tracks you across websites when you are not in an active StudySync room.
- StudySync **never** runs third-party analytics, ads, or telemetry trackers.

## 3. Data Retention & Ephemeral Storage
- All room state, chat messages, notes, and doubt flags live strictly **in server memory** for the duration of the study session.
- Rooms and all associated study content are automatically deleted **30 minutes after the last participant leaves**.
- Local extension settings (such as your preferred display name, server URL, and debug toggle) are stored locally in `chrome.storage.local` on your device.

## 4. AI Summary Processing
- When a participant requests an AI summary, only the room's shared notes, doubt flag timestamps, chat messages, and video title are sent from the StudySync server to the Google Gemini API.
- The Gemini API key is stored solely on the StudySync server and is never included in the Chrome extension bundle.

## 5. Chrome Permissions Justification
- `activeTab` & `scripting`: Used only when you explicitly attach StudySync to a generic HTML5 `<video>` page outside YouTube.
- `sidePanel`: Renders the StudySync room UI alongside your lecture video.
- `offscreen`: Maintains a reliable WebSocket connection when the Manifest V3 service worker sleeps.
- `storage`: Saves your local display name, server endpoint, and sync preferences.

## 6. Contact
If you host your own StudySync server, you control all room data in your own infrastructure.
