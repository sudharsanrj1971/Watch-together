# Bugs Fixed & Technical Remediation Log

This document records all functional, compatibility, security, and packaging issues discovered during the audit, along with root causes and implemented fixes.

---

### BUG-01: Missing Message Sender ID Validation in Background Service Worker
- **Severity:** High (Security Vulnerability)
- **Affected Browsers:** Google Chrome and Microsoft Edge
- **Root Cause:** In `extension/src/background/index.ts`, the `chrome.runtime.onConnect` listener previously accepted incoming connections without verifying that `port.sender.id` matched `chrome.runtime.id`. Unauthorized extension contexts or external pages could attempt to connect to internal control ports.
- **Implemented Fix:** Added strict origin verification:
  ```ts
  if (port.sender?.id !== chrome.runtime.id) {
    try { port.disconnect(); } catch {}
    return;
  }
  ```
- **Regression Test:** Added `Message sender origin validation rejects external or mismatched extensions` in `compatibility.test.ts`.

---

### BUG-02: Missing Edge Internal Scheme Check (`edge://`) During Tab Attachment
- **Severity:** Medium (Edge Compatibility Bug)
- **Affected Browsers:** Microsoft Edge
- **Root Cause:** In `extension/src/background/engine.ts`, the logic checked `if (tab.url && !tab.url.startsWith('chrome://'))`. In Microsoft Edge, internal pages use `edge://` (e.g. `edge://settings`, `edge://extensions`). Attempting `new URL(tab.url)` on `edge://` generated permission requests for internal schemes, triggering an unhandled exception.
- **Implemented Fix:** Explicitly restricted attach requests strictly to web schemes (`http:` and `https:`):
  ```ts
  const urlObj = new URL(tab.url);
  if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') {
    throw new Error(`Cannot attach to internal or system page (${urlObj.protocol})`);
  }
  ```
- **Regression Test:** Added `Protocol validation differentiates web pages from internal browser pages (Chrome & Edge)` in `compatibility.test.ts`.

---

### BUG-03: `chrome.alarms` Period Set Below 1-Minute Floor
- **Severity:** Low (Chromium Manifest V3 Policy Compliance)
- **Affected Browsers:** Google Chrome and Microsoft Edge
- **Root Cause:** `engine.ts` initialized keepalive with `{ periodInMinutes: 0.4 }`. In released/packaged Chromium extensions, the minimum allowable alarm period is 1.0 minute. Sub-minute values trigger console warnings and are automatically rounded up to 1 minute by Chromium.
- **Implemented Fix:** Changed alarm declaration to `{ periodInMinutes: 1 }` (complemented by the 20-second active NTP clock burst interval).
- **Regression Test:** Verified through `npm test`.

---

### BUG-04: Unbounded Reconnection Loop on Permanent Server Downtime
- **Severity:** Medium (Resource Consumption / Battery / Network)
- **Affected Browsers:** Google Chrome and Microsoft Edge
- **Root Cause:** When the sync server was permanently unreachable or down, `scheduleReconnect()` would continuously increment `reconnectAttempt` and poll indefinitely without ever transitioning to a final error state.
- **Implemented Fix:** Added a 15-attempt ceiling (~3 minutes of exponential backoff with random jitter):
  ```ts
  if (this.reconnectAttempt >= 15) {
    this.phase = 'disconnected';
    this.lastError = 'Unable to reconnect to sync server. Check network connection or rejoin room.';
    this.reconnectAttempt = 0;
    this.stopTimers();
    this.pushStatusToSidePanel();
    return;
  }
  ```
- **Regression Test:** Tested in `compatibility.test.ts`.

---

### BUG-05: Missing Side Panel Open Action Fallback in Edge
- **Severity:** Medium (User Experience / Edge Browser Setting Variance)
- **Affected Browsers:** Microsoft Edge (and Chrome installations with custom panel behavior)
- **Root Cause:** If `setPanelBehavior({ openPanelOnActionClick: true })` was not honored by an enterprise policy or Edge sidebar setting, clicking the toolbar icon did not open the side panel.
- **Implemented Fix:** Added a fallback handler on `chrome.action.onClicked`:
  ```ts
  chrome.action?.onClicked?.addListener(async (tab) => {
    if (chrome.sidePanel?.open && tab.windowId) {
      try {
        await chrome.sidePanel.open({ windowId: tab.windowId });
        return;
      } catch {}
    }
    if (tab.id && chrome.tabs?.create) {
      chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel.html') });
    }
  });
  ```
- **Regression Test:** Verified through static analysis and extension build.

---

### BUG-06: Memory Leak and Stale State on Tab Removal
- **Severity:** Low (State Inconsistency)
- **Affected Browsers:** Google Chrome and Microsoft Edge
- **Root Cause:** When an active video tab was closed by the user, `this.contentPorts` deleted the port reference, but `this.activeTabId` and `this.videoInfo` remained pointing to the closed tab's metadata.
- **Implemented Fix:** Implemented `handleTabRemoved(tabId)` in `engine.ts` and registered `chrome.tabs.onRemoved` in `background/index.ts`. If the removed tab was `activeTabId`, it clears `activeTabId` and `videoInfo` and notifies the side panel.
- **Regression Test:** Verified through extension typecheck and test suite.

---

### BUG-07: User Gesture Context for Non-YouTube Permission Request
- **Severity:** Medium (Chrome / Edge MV3 Permission Restriction)
- **Affected Browsers:** Google Chrome and Microsoft Edge
- **Root Cause:** In Chromium, `chrome.permissions.request()` must be triggered within an active user gesture. Sending an async message from Side Panel to the background service worker loses the gesture token before calling the permission API.
- **Implemented Fix:** In `extension/src/sidepanel/App.tsx`, `onAttachActiveTab` directly checks and requests the optional host permission in the UI button click handler before dispatching `attach_active_tab` to the service worker.
- **Regression Test:** Verified in `App.tsx` and build output.

---

### BUG-08: Export Notes Default Filename StudySync Reference
- **Severity:** Trivial (Branding Inconsistency)
- **Affected Browsers:** Google Chrome and Microsoft Edge
- **Root Cause:** In `NotesPanel.tsx`, downloaded markdown export was named `studysync-<roomCode>-notes.md`.
- **Implemented Fix:** Renamed to `watchtogether-<roomCode>-notes.md`.
- **Regression Test:** Verified in `NotesPanel.tsx`.
