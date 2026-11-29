# Watch Together — Privacy Policy

**Effective Date:** November 2026  
**Product:** Watch Together Chrome Extension & Sync Server  
**License:** Open Source (MIT)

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
   - Anonymous doubt flags ("I'm confused here") and upvote counts.
   - Room poll questions and game responses.
4. **Network Synchronization Telemetry**:
   - Round-trip ping timestamps (`t0..t3`) used exclusively to compute local NTP clock offset and drift correction.

---

## 3. What We Do NOT Collect

- Watch Together **never** reads, inspects, or transmits page DOM content outside the attached HTML5 `<video>` element.
- Watch Together **never** accesses form inputs, keystrokes, passwords, or payment details.
- Watch Together **never** inspects browser history, bookmarks, cookies, or tabs unrelated to the active watch party.
- Watch Together **never** executes background tracking when disconnected from a room.
- Watch Together **never** bundles third-party trackers, ad scripts, or telemetry telemetry SDKs.

---

## 4. Third-Party Services & AI Processing

- **Google Gemini API**:
  - AI summaries are generated **only when a room participant explicitly clicks "Generate Summary"**.
  - Only room-specific notes, doubt flag timestamps, chat messages, and the video title are sent to Google Gemini via the backend sync server.
  - The API key resides solely on the server and is never exposed in the Chrome extension.
- **LiveKit Cloud / Self-Hosted SFU**:
  - Voice and video chat data is transmitted peer-to-peer or via an optional LiveKit SFU instance configured by the server operator. Audio/video streams are ephemeral and never recorded or stored.

---

## 5. Data Storage & Retention

- **In-Memory Sessions**: By default, room states, chat, and notes reside in server memory and are automatically purged **30 minutes after the last participant departs**.
- **MongoDB Persistence (Optional)**: If the server administrator enables `MONGODB_URI`, room history is stored in their private database instance under their administrative control.
- **Local Browser Storage**: The Chrome extension stores your local display name, server URL, and debug preferences in `chrome.storage.local`. This data never leaves your device except to connect to your specified server.

---

## 6. Permissions Justification

| Chrome Permission | Justification |
|---|---|
| `activeTab` & `scripting` | Allows attaching to non-YouTube HTML5 video tabs only when you explicitly click **Attach to Tab**. |
| `sidePanel` | Renders the Watch Together control lounge alongside your video window. |
| `storage` | Saves your local display name and server settings across browser restarts. |
| `alarms` | Maintains the background synchronization engine alive during long playback sessions. |
| `*://*.youtube.com/*` | Enables automatic playback state detection on YouTube watch pages. |

---

## 7. Contact & Self-Hosting

Because Watch Together is open source, anyone can audit the code or host their own private server where all data remains entirely within their own infrastructure. For inquiries or questions, visit the [Watch Together GitHub Repository](https://github.com/google-ai-studio/watch-together).
