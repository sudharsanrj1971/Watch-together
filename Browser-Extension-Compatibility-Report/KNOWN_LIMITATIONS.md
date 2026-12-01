# Known Limitations & Operational Boundaries

The following known limitations and technical boundaries were identified during the audit. These are not software defects, but rather inherent characteristics of browser extension security models, video streaming protocols, and DRM architectures.

---

## 1. Protected & DRM Video Streams (Widevine / FairPlay)
- **Behavior:** On streaming services utilizing Encrypted Media Extensions (EME) with Widevine DRM (e.g. Netflix, Disney+, Amazon Prime Video), the browser blacklists 2D Canvas extraction of video frames.
- **Impact on Watch Together:**
  - Playback position, play/pause state, and playback rate synchronization remain functional.
  - Timestamped note thumbnail captures via `canvas.toDataURL()` will fail gracefully and display the message: `"Video host blocks frame capture (CORS)"`. The note itself is saved with full text and timestamp.

---

## 2. Cross-Origin Video iframes
- **Behavior:** When an HTML5 video is embedded inside a cross-origin `<iframe>` (e.g. Vimeo or custom embeds on a third-party blog) where the parent window cannot access the frame DOM:
- **Mitigation:** The extension must be attached directly to the iframe source URL rather than the wrapper page if `content_scripts` cannot penetrate the cross-origin boundary.

---

## 3. Chromium Mobile Browsers
- **Behavior:** Chrome for Android and Edge for Android do not support extension installation or the `chrome.sidePanel` API.
- **Target Platform:** Desktop Chromium browsers (Windows, macOS, Linux, ChromeOS).

---

## 4. Headless Automated Browser Testing Constraint
- **Behavior:** The current build server and CI/CD container environments run headless Linux without an X11/Wayland display server or GPU rendering pipeline.
- **Impact:** Full automated browser end-to-end tests (opening a real Chromium window, loading unpacked extension from GUI, and interacting with the browser side panel) require a real display environment.
- **Mitigation:** Static validation, unit tests, integration tests, and compilation checks run automatically. Final GUI verification must be performed once manually per release using the instructions in `CHROME_COMPATIBILITY.md` and `EDGE_COMPATIBILITY.md`.
