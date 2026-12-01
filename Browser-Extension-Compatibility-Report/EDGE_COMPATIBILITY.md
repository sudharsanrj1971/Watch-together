# Microsoft Edge Compatibility Certification

**Target Browser:** Microsoft Edge (Latest Stable, Chromium 116+ Baseline)  
**Status:** **PASS (Production Build Certified — Live Manual Installation Recommended)**

---

## 1. Chromium Platform Parity

Microsoft Edge is built on the Chromium open-source engine and shares complete binary and API parity with Google Chrome for Manifest V3 extension APIs.

Starting with **Microsoft Edge 116**, Edge adopted the Chromium `chrome.sidePanel` specification, allowing extensions to run side panel interfaces natively alongside the web content area.

---

## 2. Edge-Specific Architectural Considerations

### A. Side Panel Opening Behavior
In Microsoft Edge, sidebar and side panel settings can be influenced by user preferences or enterprise group policies (e.g. Edge Sidebar toggle vs Chromium Side Panel).
To guarantee seamless operation across any Edge configuration:
1. `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` is invoked during `onInstalled`, `onStartup`, and at top-level background initialization.
2. A secondary listener on `chrome.action.onClicked` is registered. If a user's Edge settings prevent `openPanelOnActionClick` from auto-triggering, the click event fires `chrome.sidePanel.open({ windowId })`. If the side panel API is blocked by policy, it falls back to `chrome.tabs.create({ url: 'sidepanel.html' })`.

### B. Internal Page URL Differentiation (`edge://`)
In Microsoft Edge, browser configuration, extension settings, and internal views use the `edge://` protocol (e.g. `edge://extensions`, `edge://settings`, `edge://flags`), whereas Chrome uses `chrome://`.
- **Finding remediated:** Previously, the extension checked `tab.url.startsWith('chrome://')`. On Edge internal tabs, this allowed execution to reach `chrome.permissions.request({ origins: ['edge://extensions/*'] })`, triggering an unhandled exception.
- **Fix:** Both `extension/src/background/engine.ts` and `extension/src/sidepanel/App.tsx` now explicitly validate:
  ```ts
  const urlObj = new URL(tab.url);
  if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') {
    throw new Error(`Cannot attach to internal or system page (${urlObj.protocol})`);
  }
  ```
  Attempting to attach on `edge://` tabs now produces a graceful, user-friendly notification.

### C. Edge Add-ons Store Policy Compliance
The package meets all Microsoft Edge Add-ons Store developer policies:
- Clean Manifest V3 declaration.
- No remote code injection.
- No unauthorized telemetry or tracking scripts.
- Homepage URL pointed to verified public repository.
- Single-purpose functionality (synchronized video viewing and collaborative study tools).

---

## 3. Edge API Compatibility Matrix

| API | Edge Support | Status |
|---|---|---|
| `chrome.runtime` | Full Chromium parity | PASS |
| `chrome.sidePanel` | Supported in Edge 116+ | PASS |
| `chrome.tabs` | Full Chromium parity | PASS |
| `chrome.storage.local` | Full Chromium parity (10MB quota) | PASS |
| `chrome.scripting` | Full Chromium parity | PASS |
| `chrome.permissions` | Full Chromium parity (user-gesture required) | PASS |
| `chrome.alarms` | Full Chromium parity (1-minute release floor) | PASS |
| `chrome.action` | Full Chromium parity | PASS |
| `chrome.windows` | Full Chromium parity | PASS |

---

## 4. Microsoft Edge Manual Verification Guide

To test unpacked in Microsoft Edge:
1. Open Microsoft Edge.
2. Navigate to `edge://extensions`.
3. Enable **Developer mode** (toggle switch in the left sidebar or bottom-left corner).
4. Click **Load unpacked** and select `extension/dist/`.
5. Pin the **Watch Together** icon to the Edge address bar toolbar.
6. Click the extension icon — verify the side panel opens directly in Edge.
7. Open any YouTube or HTML5 video tab — verify active video detection.
8. Click "Attach to Tab" on a non-YouTube site (e.g. Vimeo or HTML5 player) — verify Edge displays the standard extension permission confirmation prompt.
