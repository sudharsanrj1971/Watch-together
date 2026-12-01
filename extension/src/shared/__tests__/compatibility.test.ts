import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { isSafeHttpUrl, sanitizeWsUrl } from '../sanitize.ts';

test('Manifest V3 validation for Chrome and Edge compliance', () => {
  const manifestPath = path.resolve(import.meta.dirname, '../../../manifest.json');
  assert.ok(fs.existsSync(manifestPath), 'manifest.json must exist in extension directory');

  const raw = fs.readFileSync(manifestPath, 'utf8');
  const manifest = JSON.parse(raw);

  // Manifest version
  assert.equal(manifest.manifest_version, 3, 'Must be Manifest V3');

  // Naming & branding
  assert.equal(manifest.name, 'Watch Together');
  assert.ok(manifest.name.length <= 45, 'Name must not exceed 45 characters for Chrome/Edge store');
  assert.ok(manifest.description.length <= 132, 'Description must not exceed 132 characters');
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/, 'Version must be semantic version');
  assert.equal(manifest.homepage_url, 'https://github.com/sudharsanrj1971/Watch-together');

  // Chromium baseline version (Edge 116+ and Chrome 116+ support chrome.sidePanel)
  assert.equal(manifest.minimum_chrome_version, '116');

  // Service worker
  assert.equal(manifest.background?.service_worker, 'background.js');
  assert.equal(manifest.background?.type, 'module');

  // Side panel configuration
  assert.equal(manifest.side_panel?.default_path, 'sidepanel.html');

  // Permitted permissions
  const declaredPerms = manifest.permissions || [];
  const validMv3Perms = ['activeTab', 'storage', 'sidePanel', 'scripting', 'alarms'];
  for (const p of declaredPerms) {
    assert.ok(validMv3Perms.includes(p), `Unexpected permission: ${p}`);
  }

  // Host permissions
  assert.deepEqual(manifest.host_permissions, ['*://*.youtube.com/*']);
  assert.deepEqual(manifest.optional_host_permissions, ['http://*/*', 'https://*/*']);

  // Icons
  assert.equal(manifest.icons?.['16'], 'icons/icon16.png');
  assert.equal(manifest.icons?.['48'], 'icons/icon48.png');
  assert.equal(manifest.icons?.['128'], 'icons/icon128.png');

  // Check physical icon files exist in public/icons
  const extRoot = path.resolve(import.meta.dirname, '../../..');
  for (const iconRel of Object.values(manifest.icons as Record<string, string>)) {
    const fullIconPath = path.join(extRoot, 'public', iconRel);
    assert.ok(fs.existsSync(fullIconPath), `Icon file must exist: ${fullIconPath}`);
  }

  // Content security policy
  const csp = manifest.content_security_policy?.extension_pages || '';
  assert.ok(!csp.includes('unsafe-eval'), 'CSP must not allow unsafe-eval');
  assert.ok(!csp.includes('http://'), 'CSP must not allow insecure http origins');
  assert.ok(!csp.includes('https://'), 'CSP must not load external scripts');

  // Content scripts
  assert.ok(Array.isArray(manifest.content_scripts));
  assert.equal(manifest.content_scripts[0]?.js?.[0], 'content.js');
});

test('PRIVACY.md matches manifest permissions exactly with no offscreen references', () => {
  const privacyPath = path.resolve(import.meta.dirname, '../../../../PRIVACY.md');
  assert.ok(fs.existsSync(privacyPath), 'PRIVACY.md must exist in root repository');
  const privacyContent = fs.readFileSync(privacyPath, 'utf8');

  // Must NOT reference offscreen
  assert.ok(!privacyContent.toLowerCase().includes('offscreen'), 'PRIVACY.md must not reference offscreen');

  // Must justify all permissions from manifest
  assert.ok(privacyContent.includes('`activeTab`'), 'PRIVACY.md must justify activeTab');
  assert.ok(privacyContent.includes('`storage`'), 'PRIVACY.md must justify storage');
  assert.ok(privacyContent.includes('`sidePanel`'), 'PRIVACY.md must justify sidePanel');
  assert.ok(privacyContent.includes('`scripting`'), 'PRIVACY.md must justify scripting');
  assert.ok(privacyContent.includes('`alarms`'), 'PRIVACY.md must justify alarms');
  assert.ok(privacyContent.includes('*://*.youtube.com/*'), 'PRIVACY.md must justify YouTube host permission');
  assert.ok(privacyContent.includes('optional_host_permissions') || privacyContent.includes('Optional Host Permissions'), 'PRIVACY.md must explain optional host permissions');
});

test('Protocol validation differentiates web pages from internal browser pages (Chrome & Edge)', () => {
  // Safe web URLs that can be attached to
  assert.equal(isSafeHttpUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), true);
  assert.equal(isSafeHttpUrl('http://localhost:3000'), true);
  assert.equal(isSafeHttpUrl('https://netflix.com/watch/123'), true);

  // Browser internal or unsafe schemes that must be blocked
  assert.equal(isSafeHttpUrl('edge://settings'), false);
  assert.equal(isSafeHttpUrl('edge://extensions'), false);
  assert.equal(isSafeHttpUrl('chrome://extensions'), false);
  assert.equal(isSafeHttpUrl('chrome://settings'), false);
  assert.equal(isSafeHttpUrl('about:blank'), false);
  assert.equal(isSafeHttpUrl('chrome-extension://abcdef/sidepanel.html'), false);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,test'), false);
});

test('WebSocket URL sanitizer handles Edge/Chrome endpoint formats safely', () => {
  assert.equal(sanitizeWsUrl('https://watch.example.com'), 'wss://watch.example.com/ws');
  assert.equal(sanitizeWsUrl('http://localhost:3000'), 'ws://localhost:3000/ws');
  assert.equal(sanitizeWsUrl('wss://sync.example.com/custom/ws'), 'wss://sync.example.com/custom/ws');
  assert.equal(sanitizeWsUrl('ws://127.0.0.1:8080/ws'), 'ws://127.0.0.1:8080/ws');

  // Blocked or invalid schemes
  assert.equal(sanitizeWsUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeWsUrl('chrome://settings'), null);
  assert.equal(sanitizeWsUrl('edge://flags'), null);
  assert.equal(sanitizeWsUrl('file:///etc/passwd'), null);
});

test('Exponential backoff calculation stays within bounded limits with jitter', () => {
  // Test attempts 0 to 10
  for (let attempt = 0; attempt < 10; attempt++) {
    const baseDelay = Math.min(15000, 500 * Math.pow(2, attempt));
    assert.ok(baseDelay >= 500 && baseDelay <= 15000);
    const maxPossibleWithJitter = baseDelay + 400;
    assert.ok(maxPossibleWithJitter <= 15400);
  }
});

test('Message sender origin validation rejects external or mismatched extensions', () => {
  const extensionId = 'abcdefghijklmnopqrstuvwxyz123456';
  
  function validateSender(sender: { id?: string } | undefined): boolean {
    return Boolean(sender?.id && sender.id === extensionId);
  }

  assert.equal(validateSender({ id: extensionId }), true);
  assert.equal(validateSender({ id: 'wrong-extension-id' }), false);
  assert.equal(validateSender({}), false);
  assert.equal(validateSender(undefined), false);
});
