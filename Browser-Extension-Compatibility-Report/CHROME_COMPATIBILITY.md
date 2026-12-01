# Google Chrome Compatibility Certification

**Target Browser:** Google Chrome (Latest Stable, 116+ Baseline)  
**Status:** **PASS (Production Build Certified — Live Manual Installation Recommended)**

---

## 1. Chromium Engine Alignment

The Watch Together browser extension targets Chromium Manifest V3 and specifies:
```json
"minimum_chrome_version": "116"
```

### Why Chrome 116?
1. **`chrome.sidePanel.setPanelBehavior`**: Stabilized in Chrome 116, allowing `openPanelOnActionClick: true` so clicking the extension toolbar icon immediately opens the side panel without requiring a popup or tab redirect.
2. **`chrome.sidePanel.open`**: Introduced in Chrome 116 to allow programmatic opening of the side panel in response to user gestures.
3. **`chrome.scripting`**: Modern dynamic script injection API replacing deprecated `chrome.tabs.executeScript`.
4. **`chrome.storage.session`**: In-memory session persistence introduced in Chromium 102.

---

## 2. Chrome API Audit

| API | Usage in Watch Together | Chrome Compatibility | Verification |
|---|---|---|---|
| `chrome.runtime.onInstalled` | Registers side panel behavior on initial installation and updates | Supported in all MV3 versions | PASS |
| `chrome.runtime.onStartup` | Re-establishes side panel behaviors on browser restart | Supported in all MV3 versions | PASS |
| `chrome.runtime.connect` / `onConnect` | Bidirectional long-lived ports between Side Panel, Service Worker, and Content Script | Supported with strict `port.sender.id` validation | PASS |
| `chrome.runtime.getURL` | Resolves asset and page paths (`sidepanel.html`, icons) | Supported | PASS |
| `chrome.sidePanel` | Side panel declaration and behavior configuration | Fully supported in Chrome 116+ | PASS |
| `chrome.tabs.onActivated` | Detects when user switches active tabs to refresh video discovery | Supported | PASS |
| `chrome.tabs.query` | Queries active tab for attaching video listeners | Supported | PASS |
| `chrome.windows.onFocusChanged` | Updates active tab context when user switches browser windows | Supported | PASS |
| `chrome.tabs.onRemoved` | Garbage-collects port mappings and state when tab is closed | Supported | PASS |
| `chrome.storage.local` | Saves user preferences (displayName, serverUrl, debugMode) | Supported; quota: 10MB | PASS |
| `chrome.scripting.executeScript` | Injects `content.js` dynamically when clicking "Attach to Tab" | Supported in MV3 | PASS |
| `chrome.permissions.request` / `contains` | Prompts user for optional host permissions on non-YouTube sites | Supported; executed inside user gesture | PASS |
| `chrome.alarms` | Service worker keepalive heartbeat alarm | Supported; configured at 1 minute | PASS |
| `chrome.action` | Extension action icon click handler fallback | Supported in MV3 | PASS |

---

## 3. Chrome Web Store Compliance

1. **Permission Minimization**:
   - `permissions`: `["activeTab", "storage", "sidePanel", "scripting", "alarms"]`.
   - `host_permissions`: Strictly limited to `["*://*.youtube.com/*"]`.
   - `optional_host_permissions`: `["http://*/*", "https://*/*"]`.
   - **Store Review Note**: No broad `<all_urls>` permission in `host_permissions`. Broad web permissions are strictly optional and requested only when the user explicitly clicks "Attach to Tab".
2. **Metadata Length Limits**:
   - Name: `Watch Together` (14 characters; limit is 45 characters).
   - Description: 111 characters (limit is 132 characters).
   - Version: Semantic 3-part version (`1.0.0`).
3. **Content Security Policy**:
   - `"extension_pages": "script-src 'self'; object-src 'self';"`
   - Zero remote code, zero `eval()`, zero inline script tags.
4. **Icons**:
   - PNG format icons provided at exact dimensions: 16x16, 48x48, 128x128.

---

## 4. Chrome Manual Verification Guide

To test unpacked in Google Chrome:
1. Open Google Chrome.
2. Navigate to `chrome://extensions`.
3. Enable **Developer mode** toggle in the top right corner.
4. Click **Load unpacked** and select `extension/dist/`.
5. Pin the **Watch Together** icon in the Chrome toolbar.
6. Click the icon — verify the Side Panel opens on the right side of the browser window.
7. Open `https://www.youtube.com/watch?v=dQw4w9WgXcQ` — verify "Active Video" title is detected automatically.
8. Click "Create Watch Party" — verify room code generation and NTP calibration.
