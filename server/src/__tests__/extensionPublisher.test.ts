import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';
import {
  createZipArchive,
  normalizeExtensionWsUrl,
  packageExtensionZip,
  publishToChromeWebStore,
  validateExtensionBundle,
} from '../extensionPublisher.ts';

function readZipEntryNamesAndPayloads(zipBuf: Buffer): Array<{ name: string; content: Buffer }> {
  const entries: Array<{ name: string; content: Buffer }> = [];
  let offset = 0;

  while (offset + 4 <= zipBuf.length) {
    const sig = zipBuf.readUInt32LE(offset);
    if (sig !== 0x04034b50) break;

    const method = zipBuf.readUInt16LE(offset + 8);
    const compSize = zipBuf.readUInt32LE(offset + 18);
    const nameLen = zipBuf.readUInt16LE(offset + 26);
    const extraLen = zipBuf.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const name = zipBuf.subarray(nameStart, nameStart + nameLen).toString('utf8');
    const rawData = zipBuf.subarray(dataStart, dataStart + compSize);
    const content = method === 8 ? zlib.inflateRawSync(rawData) : rawData;
    entries.push({ name, content });
    offset = dataStart + compSize;
  }

  return entries;
}

test('createZipArchive creates valid PKZIP archives readable via inflateRawSync', () => {
  const archive = createZipArchive([
    { name: 'manifest.json', data: '{"manifest_version":3,"name":"Watch Together"}' },
    { name: 'icons/icon16.png', data: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]) },
  ]);

  // Verify End-Of-Central-Directory signature near tail
  assert.equal(archive.readUInt32LE(archive.length - 22), 0x06054b50);

  const parsed = readZipEntryNamesAndPayloads(archive);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].name, 'manifest.json');
  assert.equal(parsed[0].content.toString('utf8'), '{"manifest_version":3,"name":"Watch Together"}');
  assert.equal(parsed[1].name, 'icons/icon16.png');
  assert.equal(parsed[1].content.length, 8);
});

test('normalizeExtensionWsUrl converts https/http origins to wss/ws with /ws path', () => {
  assert.equal(normalizeExtensionWsUrl('https://watch.example.com'), 'wss://watch.example.com/ws');
  assert.equal(normalizeExtensionWsUrl('http://localhost:3000'), 'ws://localhost:3000/ws');
  assert.equal(normalizeExtensionWsUrl('wss://sync.example.com/ws'), 'wss://sync.example.com/ws');
  assert.equal(normalizeExtensionWsUrl('javascript:alert(1)'), 'ws://localhost:3000/ws');
});

test('validateExtensionBundle verifies required MV3 fields and catches missing files or unsafe CSP', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-val-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'icons'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'background.js'), '// bg');
    fs.writeFileSync(path.join(tmpDir, 'sidepanel.html'), '<html></html>');
    fs.writeFileSync(path.join(tmpDir, 'offscreen.html'), '<html></html>');
    fs.writeFileSync(path.join(tmpDir, 'content.js'), '// content');
    fs.writeFileSync(path.join(tmpDir, 'config.json'), '{"defaultServerUrl":"wss://example.com/ws"}');
    fs.writeFileSync(path.join(tmpDir, 'icons/icon16.png'), 'x');
    fs.writeFileSync(path.join(tmpDir, 'icons/icon48.png'), 'x');
    fs.writeFileSync(path.join(tmpDir, 'icons/icon128.png'), 'x');

    const validManifest = {
      manifest_version: 3,
      name: 'Watch Together',
      version: '1.0.0',
      description: 'Watch videos together in sync.',
      permissions: ['activeTab', 'storage', 'sidePanel', 'offscreen', 'scripting'],
      host_permissions: ['*://*.youtube.com/*'],
      background: { service_worker: 'background.js', type: 'module' },
      side_panel: { default_path: 'sidepanel.html' },
      icons: { '16': 'icons/icon16.png', '48': 'icons/icon48.png', '128': 'icons/icon128.png' },
      content_scripts: [{ matches: ['*://*.youtube.com/*'], js: ['content.js'] }],
      content_security_policy: { extension_pages: "script-src 'self'; object-src 'self';" },
    };
    fs.writeFileSync(path.join(tmpDir, 'manifest.json'), JSON.stringify(validManifest));

    const okResult = validateExtensionBundle(tmpDir);
    assert.equal(okResult.valid, true);
    assert.deepEqual(okResult.errors, []);

    // Now break CSP and remove icon128
    fs.unlinkSync(path.join(tmpDir, 'icons/icon128.png'));
    validManifest.content_security_policy.extension_pages = "script-src 'self' 'unsafe-eval';";
    fs.writeFileSync(path.join(tmpDir, 'manifest.json'), JSON.stringify(validManifest));

    const badResult = validateExtensionBundle(tmpDir);
    assert.equal(badResult.valid, false);
    assert.ok(badResult.errors.some((e) => e.includes('icons/icon128.png')));
    assert.ok(badResult.errors.some((e) => e.includes('unsafe-eval')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('packageExtensionZip builds/validates real extension and stamps config.json', async () => {
  const artifact = await packageExtensionZip({
    defaultServerUrl: 'https://watch.example.com',
    rebuild: true,
    writeToDisk: false,
  });

  assert.equal(artifact.validation.valid, true);
  assert.equal(artifact.defaultServerUrl, 'wss://watch.example.com/ws');
  assert.match(artifact.fileName, /^watch-together-extension-v\d+\.\d+\.\d+\.zip$/);

  const entries = readZipEntryNamesAndPayloads(artifact.zipBuffer);
  const configEntry = entries.find((e) => e.name === 'config.json');
  assert.ok(configEntry, 'config.json must be embedded inside ZIP');
  const parsedCfg = JSON.parse(configEntry.content.toString('utf8')) as { defaultServerUrl: string };
  assert.equal(parsedCfg.defaultServerUrl, 'wss://watch.example.com/ws');
  assert.ok(entries.some((e) => e.name === 'manifest.json'));
  assert.ok(entries.some((e) => e.name === 'background.js'));
  assert.ok(entries.some((e) => e.name === 'content.js'));
});

test('publishToChromeWebStore executes OAuth token exchange, ZIP upload, and publish call', async () => {
  const calls: Array<{ url: string; method: string }> = [];
  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ url, method });

    if (url.includes('oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'mock-access-token' }), { status: 200 });
    }
    if (url.includes('/upload/chromewebstore/v1.1/items/')) {
      return new Response(JSON.stringify({ uploadState: 'SUCCESS' }), { status: 200 });
    }
    if (url.includes('/chromewebstore/v1.1/items/') && url.includes('/publish')) {
      return new Response(JSON.stringify({ status: ['OK'] }), { status: 200 });
    }
    return new Response('Not found', { status: 404 });
  };

  const result = await publishToChromeWebStore({
    zipBuffer: Buffer.from('PKTEST'),
    version: '1.0.0',
    extensionId: 'abcdefghijklmnopqrstuvwxyzabcdef',
    clientId: 'client-id',
    clientSecret: 'client-secret',
    refreshToken: 'refresh-token',
    publishTarget: 'default',
    fetchImpl: mockFetch,
  });

  assert.equal(result.uploadState, 'SUCCESS');
  assert.equal(result.published, true);
  assert.deepEqual(result.publishStatus, ['OK']);
  assert.equal(calls.length, 3);
  assert.equal(calls[1].method, 'PUT');
  assert.equal(calls[2].method, 'POST');
});
