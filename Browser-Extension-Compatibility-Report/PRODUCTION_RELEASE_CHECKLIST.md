# Production Release Readiness Checklist

**Release Candidate:** Watch Together Extension v1.0.0  
**Target Stores:** Chrome Web Store & Microsoft Edge Add-ons (Manual GitHub Releases distribution primary)

---

## Pre-Release Verification Gates

| # | Verification Item | Required Standard | Status | Verified By |
|---|---|---|---|---|
| 1 | **Manifest V3 Specification** | `manifest_version: 3`, valid keys, 116+ min version | **VERIFIED** | `validateExtensionBundle` + `compatibility.test.ts` |
| 2 | **Permissions Audit** | Least privilege: `activeTab`, `storage`, `sidePanel`, `scripting`, `alarms` | **VERIFIED** | Code audit & manifest inspection |
| 3 | **Host Permissions Minimization** | Pre-declared only for `*://*.youtube.com/*`; all other origins optional | **VERIFIED** | Manifest inspection |
| 4 | **Content Security Policy** | `script-src 'self'; object-src 'self';` (no unsafe-eval or remote origins) | **VERIFIED** | CSP validator |
| 5 | **Cross-Browser Engine Alignment** | Code tested against Chromium 116+ standards (Chrome & Edge) | **VERIFIED** | API audit |
| 6 | **Message Origin Validation** | `port.sender.id === chrome.runtime.id` enforced on all ports | **VERIFIED** | `extension/src/background/index.ts` |
| 7 | **Production URL Guards** | Missing or non-`wss://` `VITE_EXTENSION_WS_URL` aborts release build | **VERIFIED** | `extension/vite.config.ts` |
| 8 | **No Hardcoded Development Configs** | No localhost endpoints in production `config.json` | **VERIFIED** | `packageZip.ts` inspection |
| 9 | **Package Integrity & Layout** | ZIP archive has `manifest.json` at top level with SHA-256 checksum | **VERIFIED** | `packageZip.ts` & binary parser |
| 10 | **Asset Completeness** | PNG icons (16, 48, 128) present and valid in bundle | **VERIFIED** | File system audit |
| 11 | **Automated Test Coverage** | 100% test pass rate across all suites (Server: 28, Extension: 16) | **VERIFIED** | Node.js test runner |
| 12 | **TypeScript & Compilation** | 0 type errors; clean production build with Vite | **VERIFIED** | `tsc --noEmit` + `vite build` |
| 13 | **Windows Compatibility** | All build scripts use `cross-env` and pure-Node zip packaging | **VERIFIED** | Root `package.json` |
| 14 | **User Installation Guide** | Detailed manual installation instructions documented for Chrome and Edge | **VERIFIED** | `README.md` & `INSTALLATION.md` |

---

## Release Recommendation

**Verdict:** **CONDITIONALLY READY**  
**Condition:** All programmatic, build, manifest, security, packaging, and unit/integration test gates have passed (100%). Perform a one-time physical visual check in a live desktop Google Chrome and Microsoft Edge instance before publishing public download links.
