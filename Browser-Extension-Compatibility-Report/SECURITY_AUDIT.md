# Security Audit & Risk Assessment

**Project:** Watch Together Browser Extension  
**Target Platform:** Chromium Manifest V3 (Google Chrome & Microsoft Edge)  
**Audit Scope:** CSP, Injection, Inter-Component Messaging, WebSocket Security, and Privacy  
**Overall Result:** **PASS (Zero High or Critical Vulnerabilities)**

---

## 1. Executive Summary

A comprehensive security audit of the Watch Together extension and its integration boundaries was performed. The extension conforms to the strictest Chromium Manifest V3 security requirements:
- Zero remote script execution.
- Zero `eval()` or `Function()` constructors.
- Zero `dangerouslySetInnerHTML` usage.
- Strict inter-component message sender origin verification.
- Safe protocol gating restricting attachments strictly to `http:` and `https:`.

---

## 2. Threat Vector Analysis & Audit Results

### A. Content Security Policy (CSP) & Remote Code Execution
- **Declared Policy:**
  ```text
  script-src 'self'; object-src 'self';
  ```
- **Evaluation:**
  - Evaluated against Chrome Web Store and Edge Add-ons Store rules.
  - No `unsafe-eval` or `unsafe-inline` directives.
  - No external CDN scripts (e.g. unpkg, cdnjs, Google Tag Manager).
  - All executable code is bundled locally during build (`dist/assets/`, `dist/background.js`, `dist/content.js`).
- **Status:** **PASS**

### B. Message Passing & Sender Validation (BUG-01 Remediated)
- **Vulnerability Analyzed:** Extension components exchange data using `chrome.runtime.Port`. Without checking `port.sender.id`, external malicious extensions or unauthorized frames could connect to the background service worker.
- **Remediation Implemented in `extension/src/background/index.ts`:**
  ```ts
  chrome.runtime.onConnect.addListener((port) => {
    if (port.sender?.id !== chrome.runtime.id) {
      try {
        port.disconnect();
      } catch {}
      return;
    }
    // Proceed with verified internal connection...
  });
  ```
- **Status:** **PASS (VERIFIED)**

### C. Protocol & Scheme Restriction (BUG-02 Remediated)
- **Vulnerability Analyzed:** Calling `chrome.scripting.executeScript` or `chrome.permissions.request` against internal schemes (`edge://`, `chrome://`, `about:`, `file:`) could trigger unhandled exceptions or expose internal browser state.
- **Remediation Implemented:**
  ```ts
  const urlObj = new URL(tab.url);
  if (urlObj.protocol !== 'http:' && urlObj.protocol !== 'https:') {
    throw new Error(`Cannot attach to internal or system page (${urlObj.protocol})`);
  }
  ```
- **Status:** **PASS (VERIFIED)**

### D. WebSocket Connection Security & Production Enforcement
- **Protocol Security:**
  - Development builds default to `ws://localhost:3000/ws`.
  - Production builds (`NODE_ENV=production`) strictly require `VITE_EXTENSION_WS_URL` and enforce `wss://` (TLS encrypted).
  - Attempting to build production without a `wss://` URL immediately aborts the build process with:
    `"Set VITE_EXTENSION_WS_URL to your deployed wss:// server before building a release."`
- **Authentication & Room Access:**
  - Room joins issue unique session tokens (`sessionToken`).
  - REST endpoints validate room bearer membership.
  - Production guards block `/metrics` and debug parameters.
- **Status:** **PASS**

### E. Cross-Site Scripting (XSS) & Data Sanitization
- **Chat & Notes Input:**
  - Sanitized with `sanitizeText()` removing ASCII control characters (`\u0000-\u0008`, `\u000B`, etc.) and enforcing 500-character limits.
  - Rendered entirely using React text nodes (zero raw HTML injection).
- **Markdown Export:**
  - `escapeMarkdown()` strips HTML tags (`<[^>]*>`) and escapes markdown special characters (`\`, `` ` ``, `*`, `_`, `[`, `]`, `(`, `)`, `#`, `+`, `-`, `!`, `>`, `|`).
- **Canvas Thumbnail Capture:**
  - Validates `data:image/(jpeg|webp|png);base64,...` format and caps payload length to 24 KB.
  - Cross-origin canvas tainting (CORS) is caught in a `try/catch` block, safely reporting `'Video host blocks frame capture (CORS)'` without crashing.
- **Status:** **PASS**

### F. Secret Exposure & Credentials
- **Source Code Scan:**
  - No API keys, passwords, or cloud credentials are hardcoded in the extension codebase.
  - Secrets are kept in backend server environment variables (`AUTH_SECRET`, `GEMINI_API_KEY`).
  - `.gitignore` prevents accidental commit of `.env` files.
- **Status:** **PASS**
