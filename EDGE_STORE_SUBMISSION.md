# Microsoft Edge Add-ons Store Submission Guide

This document contains all materials, descriptions, reviewer certification notes, and checklists required to submit **Watch Together** to the **Microsoft Edge Partner Center**.

---

## 1. Store Listing Metadata

| Field | Value | Constraints / Notes |
|---|---|---|
| **Extension Name** | `Watch Together` | Matches `manifest.json` `name` |
| **Short Description** | `Watch videos together in real-time sync with friends. Works with YouTube and HTML5 video.` | 89 chars (Limit: 100 chars) |
| **Manifest Description** | `Watch videos together in low-latency sync with live chat. Works with YouTube and HTML5 video pages.` | 99 chars (Limit: 132 chars) |
| **Version** | `1.0.0` | Matches `manifest.json` `version` |
| **Category** | `Productivity` or `Social` | Primary category |
| **Website / Homepage** | `https://github.com/sudharsanrj1971/Watch-together` | Open source repository |
| **Support URL** | `https://github.com/sudharsanrj1971/Watch-together/issues` | Issue tracker |
| **Privacy Policy URL** | `https://raw.githubusercontent.com/sudharsanrj1971/Watch-together/main/PRIVACY.md` | Required by Edge Store |

---

## 2. Long Description (Partner Center Listing)

```markdown
Watch Together is a lightweight, privacy-focused browser extension that lets you watch videos in perfect synchronization with friends, study partners, and colleagues.

Built with Manifest V3 and native Microsoft Edge Side Panel support, Watch Together docks neatly next to your video player without obscuring your viewing experience or requiring clunky overlays.

### Key Features

- **Sub-Second Synchronization**: Millisecond-accurate NTP clock synchronization and adaptive drift correction keep all participants perfectly aligned.
- **YouTube & HTML5 Video Support**:
  - Automatically attaches to YouTube watch pages (`*://*.youtube.com/*`).
  - Supports non-YouTube web pages hosting HTML5 video players via the on-demand "Attach to Tab" button.
- **Native Edge Side Panel**: Open the lobby, participant list, chat, and notes directly in Microsoft Edge's browser sidebar.
- **Real-Time Group Chat & Reactions**: Send instant text messages and animated emoji reactions synchronized with video moments.
- **Timestamped Shared Notes**: Take notes pinned directly to specific video timestamps for review, lectures, or study sessions.
- **Host & Room Controls**: Flexible permission settings allow either the host to control playback or all participants to seek, play, and pause cooperatively.
- **Session Auto-Recovery**: Reconnects seamlessly if network disruptions occur or if the browser service worker idles.
- **Privacy & Security First**: Zero tracking, zero telemetry, zero advertisements. No login accounts or passwords required.

### How to Use

1. Navigate to any video on YouTube (or an HTML5 video page).
2. Click the **Watch Together** extension icon in your toolbar to open the Side Panel.
3. Click **Create Room** and copy the 6-character room code.
4. Share the room code with your friends or study group.
5. As participants join, video playback, pausing, and seeking will automatically sync across all screens!
```

---

## 3. Notes for Certification (Reviewer Instructions)

Copy and paste the following into the **Notes for certification** text box in Microsoft Partner Center:

```text
Dear Microsoft Edge Extension Review Team,

Thank you for reviewing Watch Together. Below are instructions and context to help you test and verify the extension:

1. ARCHITECTURE & HOSTING:
- Watch Together is an open-source real-time video synchronization extension (Manifest V3).
- The extension communicates with a secure WebSocket server (wss://) to synchronize video play/pause/seek events and relay room chat messages.
- The repository and full source code are publicly audited at: https://github.com/sudharsanrj1971/Watch-together

2. STEP-BY-STEP TESTING INSTRUCTIONS (Two Browser Windows):
To verify real-time video synchronization:
Step A: Open Microsoft Edge and navigate to a public YouTube video (e.g., https://www.youtube.com/watch?v=dQw4w9WgXcQ or any Creative Commons video).
Step B: Click the Watch Together toolbar icon to open the Edge Side Panel.
Step C: Enter any display name (e.g. "Reviewer 1") and click "Create Room". A 6-character room code will appear (e.g., "ABC123").
Step D: Open a second Edge window (or an InPrivate window) and navigate to the same YouTube video URL.
Step E: Open the Watch Together Side Panel in the second window, enter "Reviewer 2", paste the room code from Step C, and click "Join Room".
Step F: In Window 1, play the video, pause the video, or seek to a different timestamp. Observe that Window 2 instantly mirrors playback state, timestamp, and pause/play status with sub-second accuracy.
Step G: Send a chat message or emoji reaction in Window 1 and observe that it appears in real-time in Window 2.

3. OPTIONAL HOST PERMISSIONS JUSTIFICATION (http://*/*, https://*/*):
- The extension declares optional_host_permissions for "http://*/*" and "https://*/*" to allow users to sync custom HTML5 video elements on non-YouTube web pages (such as university lecture portals or open-web video hosts).
- Strict user-gesture requirement: These permissions are NEVER requested during installation, initialization, or tab navigation.
- Permission is only requested when the user explicitly clicks the "Attach to Tab" button inside the Side Panel, prompting an explicit browser dialog via chrome.permissions.request({ origins: [origin] }).
- If the user denies permission, the extension gracefully handles the denial and alerts the user without crashing.

4. SERVICE WORKER & PERSISTENCE:
- The background service worker uses chrome.storage.local to persist active room session tokens so that brief service worker idling does not drop active room sessions.

If you have any questions or require custom test credentials, please contact the maintainer via the GitHub repository issues page.
```

---

## 4. Visual Assets Checklist

Prepare the following image assets before submitting to Partner Center:

| Asset | Size | Format | Required |
|---|---|---|---|
| Extension Icon | 16x16 | PNG | Yes (in bundle: `icons/icon16.png`) |
| Extension Icon | 48x48 | PNG | Yes (in bundle: `icons/icon48.png`) |
| Extension Icon | 128x128 | PNG | Yes (in bundle: `icons/icon128.png`) |
| Store Logo | 300x300 | PNG | Yes (Partner Center listing) |
| Store Small Tile | 440x280 | PNG | Optional (Promotional) |
| Store Large Tile | 1400x560 | PNG | Optional (Hero banner) |
| Screenshots (1-5) | 1280x800 or 1920x1080 | PNG | Recommended (Side Panel docked next to video) |

---

## 5. Packaging the Release ZIP

Production builds enforce secure WebSocket connections (`wss://`) and prevent dev endpoints (`ws://localhost`) from shipping to the store.

Run the packaging command from the repository root:

```bash
# 1. Ensure dependencies are installed
npm install

# 2. Package the extension with your production WSS endpoint
VITE_EXTENSION_WS_URL=wss://your-sync-domain.example.com/ws npm run extension:zip
```

The output file will be generated at:
`extension/release/watch-together-extension-v1.0.0.zip`

Verify the package contents:
```bash
npm run extension:validate
```
