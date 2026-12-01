# Watch Together — Privacy Policy

**Effective Date:** December 1, 2026  
**Product:** Watch Together Browser Extension & Sync Server  
**License:** Open Source (MIT)  
**Repository:** https://github.com/sudharsanrj1971/Watch-together

---

## 1. Principles of Data Minimization

Watch Together is an open-source, self-hostable synchronized video watching system designed strictly around **data minimization** and participant privacy. We do not operate advertising networks, track browsing behavior, sell personal data, or utilize commercial analytics SDKs.

---

## 2. Information Collected and Transmitted

When you actively connect to a Watch Together room, the extension transmits only the data necessary to synchronize playback and facilitate room interaction:

1. **Temporary Display Name**: A user-specified alias chosen in the Side Panel lobby. No user accounts, passwords, email addresses, or phone numbers are required.
2. **Video Playback Metadata**:
   - Current video URL and video ID (only for the active tab when attached to a room).
   - Video title and duration.
   - Playhead timestamp (in seconds), play/pause state, and playback rate.
3. **Room Collaboration Content**:
   - Text chat messages and emoji reaction bursts.
   - Timestamped notes and optional video frame thumbnails snapped by the user.
   - Anonymous doubt flags and upvote counts.
4. **Network Synchronization Telemetry**:
   - Round-trip ping timestamps (`t0..t3`) used exclusively to compute local NTP clock offset and drift correction.

---

## 3. What We Do NOT Collect

- Watch Together **never** reads, inspects, or transmits page DOM content outside the attached HTML5 `<video>` element.
- Watch Together **never** accesses form inputs, keystrokes, passwords, or payment details.
- Watch Together **never** inspects browser history, bookmarks, cookies, or tabs unrelated to the active watch party.
- Watch Together **never** executes background tracking when disconnected from a room.
- Watch Together **never** bundles third-party trackers, ad scripts, or telemetry SDKs.

---

## 4. Third-Party Services & AI Processing

- **Google Gemini API**:
  - AI summaries are generated **only when a room participant explicitly clicks "Generate Summary"**.
  - Only room-specific notes, doubt flag timestamps, chat messages, and the video title are sent to Google Gemini via the backend sync server.
  - The API key resides solely on the server and is never exposed in the browser extension.

---

## 5. Data Storage & Retention

- **In-Memory Sessions**: By default, room states, chat, and notes reside in server memory and are automatically purged **30 minutes after the last participant departs**.
- **MongoDB Persistence (Optional)**: If the server administrator enables `MONGODB_URI`, room history is stored in their private database instance under their administrative control.
- **Local Browser Storage**: The browser extension stores your local display name, server URL, sync preferences, and session recovery tokens in `chrome.storage.local`. This data never leaves your device except to connect to your specified server.

---

## 6. Permissions Justification

| Permission | Justification |
|---|---|
| `activeTab` | Grants temporary access to the active tab to discover video elements when you click "Attach to Tab". |
| `storage` | Saves your display name, server WebSocket endpoint, and sync preferences locally on your device. |
| `sidePanel` | Renders the Watch Together control room, chat, and notes UI docked alongside your video in Edge and Chrome. |
| `scripting` | Injects the playback sync listener into non-YouTube HTML5 video tabs only when you explicitly click "Attach to Tab". |
| `alarms` | Triggers a periodic background heartbeat to keep the WebSocket synchronization connection stable during long playback sessions. |
| `*://*.youtube.com/*` (Host Permission) | Enables automatic playback state detection and synchronization on YouTube watch pages. |
| `http://*/*` & `https://*/*` (Optional Host Permissions) | Requested on-demand per site only when you click "Attach to Tab" to sync video on other web pages; never requested automatically upon installation. |

### Optional Host Permissions (`http://*/*` and `https://*/*`) Reviewer Disclosure
- **Scope & Purpose**: The extension supports synchronizing HTML5 video players on arbitrary third-party web domains (such as video lectures, educational platforms, and open-web video hosts).
- **Strict User-Gesture Binding**: These broad permissions are **NEVER** requested at install time or extension load time. They are requested exclusively inside an interactive click handler (`chrome.permissions.request`) triggered by the user clicking the "Attach to Tab" button in the side panel.
- **Data Minimization & Graceful Degradation**: Permission is requested only for the specific origin of the active tab (`${origin}/*`). If the user declines the permission prompt, the extension catches the rejection, informs the user with an in-UI notice ("Permission to access this website was declined"), and takes no further action.

---

## 7. Contact & Self-Hosting

Because Watch Together is open source, anyone can audit the code or host their own private server where all data remains entirely within their own infrastructure. For inquiries, visit the [Watch Together GitHub Repository](https://github.com/sudharsanrj1971/Watch-together).
