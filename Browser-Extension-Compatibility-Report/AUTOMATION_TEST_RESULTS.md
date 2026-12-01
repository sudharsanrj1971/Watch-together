# Automated Test Execution Results

**Execution Date:** December 2026  
**Node.js Version:** v22.23.5  
**NPM Version:** 10.9.2  
**Vite Version:** 8.4.0  
**Overall Automation Pass Rate:** **100% (44 / 44 Tests Passed, 0 Failures)**

---

## 1. Package Installation Verification

### Command: `npm install` (Root Workspace)
```text
added 1 package, removed 2 packages, changed 25 packages, and audited 306 packages in 2s
53 packages are looking for funding
  run `npm fund` for details
found 0 vulnerabilities
```
**Exit Code:** 0

### Command: `cd extension && npm install`
```text
added 3 packages, and audited 57 packages in 2s
11 packages are looking for funding
  run `npm fund` for details
found 0 vulnerabilities
```
**Exit Code:** 0  
*(Resolved cleanly without `--legacy-peer-deps` or `--force`)*

---

## 2. Static Analysis & Type Checking

### Command: `npm run lint` (Root Workspace)
```text
> watch-together@1.0.0 lint
> tsc --noEmit
```
**Exit Code:** 0  
**Result:** 0 errors

### Command: `cd extension && npm run typecheck`
```text
> watch-together-extension@1.0.0 typecheck
> tsc --noEmit
```
**Exit Code:** 0  
**Result:** 0 errors

---

## 3. Unit and Integration Test Results

### Command: `cd extension && npm test`
```text
> watch-together-extension@1.0.0 test
> node --experimental-strip-types --test src/shared/__tests__/*.test.ts

TAP version 13
# Subtest: computeClockSample calculates NTP offset and RTT accurately
ok 1 - computeClockSample calculates NTP offset and RTT accurately
# Subtest: computeClockSample handles asymmetric jitter gracefully
ok 2 - computeClockSample handles asymmetric jitter gracefully
# Subtest: computeMedianLowestRttOffset selects 5 lowest-RTT samples and returns median offset
ok 3 - computeMedianLowestRttOffset selects 5 lowest-RTT samples and returns median offset
# Subtest: ClockSyncManager calibrates after 8 rounds and smooths subsequent updates via EMA
ok 4 - ClockSyncManager calibrates after 8 rounds and smooths subsequent updates via EMA
# Subtest: Manifest V3 validation for Chrome and Edge compliance
ok 5 - Manifest V3 validation for Chrome and Edge compliance
# Subtest: Protocol validation differentiates web pages from internal browser pages (Chrome & Edge)
ok 6 - Protocol validation differentiates web pages from internal browser pages (Chrome & Edge)
# Subtest: WebSocket URL sanitizer handles Edge/Chrome endpoint formats safely
ok 7 - WebSocket URL sanitizer handles Edge/Chrome endpoint formats safely
# Subtest: Exponential backoff calculation stays within bounded limits with jitter
ok 8 - Exponential backoff calculation stays within bounded limits with jitter
# Subtest: Message sender origin validation rejects external or mismatched extensions
ok 9 - Message sender origin validation rejects external or mismatched extensions
# Subtest: computeExpectedPositionSec freezes when paused and advances when playing
ok 10 - computeExpectedPositionSec freezes when paused and advances when playing
# Subtest: decideDriftCorrection does nothing inside +/-60ms deadband
ok 11 - decideDriftCorrection does nothing inside +/-60ms deadband
# Subtest: decideDriftCorrection adjusts playback rate smoothly for 60ms..1500ms drift
ok 12 - decideDriftCorrection adjusts playback rate smoothly for 60ms..1500ms drift
# Subtest: decideDriftCorrection enforces hysteresis before restoring target rate (<30ms)
ok 13 - decideDriftCorrection enforces hysteresis before restoring target rate (<30ms)
# Subtest: decideDriftCorrection triggers hard seek above 1500ms and ignores while buffering/seeking
ok 14 - decideDriftCorrection triggers hard seek above 1500ms and ignores while buffering/seeking
# Subtest: getSyncHealthStatus maps drift thresholds to green/yellow/red
ok 15 - getSyncHealthStatus maps drift thresholds to green/yellow/red
# Subtest: PLAYBACK_RATES includes 0.5x..2x and drift adjustment supports 0.5x and 2x targets
ok 16 - PLAYBACK_RATES includes 0.5x..2x and drift adjustment supports 0.5x and 2x targets
1..16
# tests 16
# pass 16
# fail 0
```
**Exit Code:** 0  
**Pass Rate:** 16 / 16 (100%)

### Command: `npm test` (Full Workspace: Server + Extension)
- **Server Test Suite**: 28 passed, 0 failed.
- **Extension Test Suite**: 16 passed, 0 failed.
- **Total**: 44 passed, 0 failed.  
**Exit Code:** 0

---

## 4. Production Build & Packaging Execution

### Command: `npm run build` (Web Application)
```text
vite v8.4.0 building client environment for production...
transforming...
✓ 2120 modules transformed.
rendering chunks...
computing gzip size...
dist/index.html                     1.75 kB │ gzip:   0.65 kB
dist/assets/index-BQsxiHF1.css     67.85 kB │ gzip:  11.83 kB
dist/assets/index-Brkax9Xh.js   1,498.53 kB │ gzip: 409.91 kB
✓ built in 1.17s
```
**Exit Code:** 0

### Command: `VITE_EXTENSION_WS_URL=wss://example.com/ws npm run extension:zip`
```text
> watch-together@1.0.0 extension:zip
> npm run extension:build && cross-env NODE_ENV=production tsx scripts/packageZip.ts

> watch-together@1.0.0 extension:build
> cross-env NODE_ENV=production vite build extension --config extension/vite.config.ts

vite v8.4.0 building client environment for production...
transforming...
✓ 1674 modules transformed.
rendering chunks...
computing gzip size...
extension/dist/sidepanel.html                   0.60 kB │ gzip:  0.36 kB
extension/dist/assets/sidepanel-BjE8Fq5-.css   27.70 kB │ gzip:  5.84 kB
extension/dist/assets/syncEngine-kyo2Es6A.js    4.34 kB │ gzip:  1.76 kB
extension/dist/background.js                   23.52 kB │ gzip:  5.87 kB
extension/dist/assets/sidepanel-Cywjztci.js   267.71 kB │ gzip: 81.42 kB
✓ built in 440ms
Packaged watch-together-extension-v1.0.0.zip (121.1 KB, sha256=d50bd3ff8294d4725c4c743bc438aa45a304d37da4ce17b8fa5d741eab669c10)
Output: /app/applet/extension/release/watch-together-extension-v1.0.0.zip
Sync server endpoint: wss://example.com/ws
```
**Exit Code:** 0

---

## 5. ZIP Structure Verification
Inspected using Node.js binary ZIP parser:
```text
Zip entries (11 files):
 - assets/sidepanel-BjE8Fq5-.css
 - assets/sidepanel-Cywjztci.js
 - assets/syncEngine-kyo2Es6A.js
 - background.js
 - config.json
 - content.js
 - icons/icon128.png
 - icons/icon16.png
 - icons/icon48.png
 - manifest.json
 - sidepanel.html

Verified: manifest.json is at zip root: true
```
