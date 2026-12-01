import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const execFileAsync = promisify(execFile);

export interface ZipEntryInput {
  name: string;
  data: Buffer | string;
  mtime?: Date;
}

export interface ExtensionManifestSummary {
  manifest_version: number;
  name: string;
  short_name?: string;
  version: string;
  minimum_chrome_version?: string;
  description: string;
  permissions: string[];
  host_permissions: string[];
  icons?: Record<string, string>;
  action?: { default_icon?: Record<string, string>; default_title?: string };
  background?: { service_worker?: string; type?: string };
  side_panel?: { default_path?: string };
  content_scripts?: Array<{ matches?: string[]; js?: string[] }>;
  content_security_policy?: { extension_pages?: string };
}

export interface ExtensionBundleFile {
  relativePath: string;
  sizeBytes: number;
}

export interface ExtensionValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  manifest: ExtensionManifestSummary | null;
  files: ExtensionBundleFile[];
  totalBytes: number;
  distDir: string;
}

export interface PackagedExtensionArtifact {
  fileName: string;
  version: string;
  zipBuffer: Buffer;
  sha256: string;
  defaultServerUrl: string;
  validation: ExtensionValidationResult;
  outputPath?: string;
}

export interface ChromeWebStorePublishResult {
  extensionId: string;
  version: string;
  uploadState: string;
  published: boolean;
  publishTarget?: 'default' | 'trustedTesters';
  publishStatus?: string[];
  statusDetail?: string[];
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(buf: Buffer): number {
  const nativeCrc = (zlib as unknown as { crc32?: (data: Buffer) => number }).crc32;
  if (typeof nativeCrc === 'function') {
    return nativeCrc(buf) >>> 0;
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function toDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getUTCFullYear());
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const mins = date.getUTCMinutes();
  const secs = Math.floor(date.getUTCSeconds() / 2);
  const dosTime = (hours << 11) | (mins << 5) | secs;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

/**
 * Pure-Node PKZIP archive builder using DEFLATE (method 8) + UTF-8 filenames.
 * Zero external CLI/npm dependencies so packaging works in any runtime.
 */
export function createZipArchive(entries: ZipEntryInput[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const cleanName = entry.name.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!cleanName || cleanName.includes('..')) {
      throw new Error(`Invalid archive entry path: ${entry.name}`);
    }
    const nameBuf = Buffer.from(cleanName, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const compressedBuf = zlib.deflateRawSync(rawBuf, { level: 9 });
    const useDeflate = compressedBuf.length < rawBuf.length;
    const payload = useDeflate ? compressedBuf : rawBuf;
    const method = useDeflate ? 8 : 0;
    const crc = computeCrc32(rawBuf);
    const { dosTime, dosDate } = toDosTimeDate(entry.mtime ?? new Date());

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed: 2.0
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, payload);

    // Central Directory Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 filename flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDirBuffer = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuffer, eocd]);
}

export function resolveWorkspaceRoot(): string {
  const cwd = process.cwd();
  if (fs.existsSync(path.join(cwd, 'extension', 'manifest.json'))) {
    return cwd;
  }
  const parent = path.resolve(cwd, '..');
  if (fs.existsSync(path.join(parent, 'extension', 'manifest.json'))) {
    return parent;
  }
  return cwd;
}

export function resolveExtensionDirs(rootDir = resolveWorkspaceRoot()): {
  rootDir: string;
  extensionDir: string;
  distDir: string;
  releaseDir: string;
} {
  const extensionDir = path.join(rootDir, 'extension');
  return {
    rootDir,
    extensionDir,
    distDir: path.join(extensionDir, 'dist'),
    releaseDir: path.join(extensionDir, 'release'),
  };
}

function walkFilesRecursive(baseDir: string, currentDir = baseDir): ExtensionBundleFile[] {
  if (!fs.existsSync(currentDir)) return [];
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  const results: ExtensionBundleFile[] = [];

  for (const item of entries) {
    if (item.name.startsWith('.')) continue;
    const full = path.join(currentDir, item.name);
    if (item.isDirectory()) {
      results.push(...walkFilesRecursive(baseDir, full));
    } else if (item.isFile()) {
      const stat = fs.statSync(full);
      results.push({
        relativePath: path.relative(baseDir, full).replace(/\\/g, '/'),
        sizeBytes: stat.size,
      });
    }
  }

  return results.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

export function validateExtensionBundle(distDir: string): ExtensionValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const files = walkFilesRecursive(distDir);
  const totalBytes = files.reduce((sum, f) => sum + f.sizeBytes, 0);
  const fileSet = new Set(files.map((f) => f.relativePath));

  const manifestPath = path.join(distDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    return {
      valid: false,
      errors: ['Missing manifest.json in built extension bundle.'],
      warnings,
      manifest: null,
      files,
      totalBytes,
      distDir,
    };
  }

  let manifest: ExtensionManifestSummary | null = null;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as ExtensionManifestSummary;
  } catch (err) {
    return {
      valid: false,
      errors: [`Invalid JSON in manifest.json: ${err instanceof Error ? err.message : String(err)}`],
      warnings,
      manifest: null,
      files,
      totalBytes,
      distDir,
    };
  }

  if (manifest.manifest_version !== 3) {
    errors.push(`manifest_version must be 3 (received ${String(manifest.manifest_version)}).`);
  }
  if (!manifest.name || manifest.name.trim().length === 0) {
    errors.push('manifest.name is required.');
  } else if (manifest.name.length > 45) {
    errors.push(`manifest.name exceeds Chrome Web Store 45-character limit (${manifest.name.length} chars).`);
  }
  if (!manifest.version || !/^\d+(\.\d+){0,3}$/.test(manifest.version)) {
    errors.push('manifest.version must contain 1 to 4 dot-separated integers.');
  }
  if (!manifest.description || manifest.description.trim().length === 0) {
    errors.push('manifest.description is required.');
  } else if (manifest.description.length > 132) {
    errors.push(`manifest.description exceeds Chrome Web Store 132-character limit (${manifest.description.length} chars).`);
  }

  const requiredFiles: string[] = [];
  if (manifest.background?.service_worker) {
    requiredFiles.push(manifest.background.service_worker);
  } else {
    errors.push('manifest.background.service_worker is required for MV3.');
  }
  if (manifest.side_panel?.default_path) {
    requiredFiles.push(manifest.side_panel.default_path);
  }
  if (manifest.permissions?.includes('offscreen') && !fileSet.has('offscreen.html')) {
    errors.push('offscreen permission is declared but offscreen.html is missing from dist.');
  }
  for (const size of ['16', '48', '128']) {
    const iconRel = manifest.icons?.[size];
    if (!iconRel) {
      errors.push(`Missing ${size}x${size} icon entry in manifest.icons.`);
    } else {
      requiredFiles.push(iconRel);
    }
  }
  if (manifest.action?.default_icon) {
    for (const iconRel of Object.values(manifest.action.default_icon)) {
      if (iconRel) requiredFiles.push(iconRel);
    }
  }
  for (const cs of manifest.content_scripts ?? []) {
    for (const jsRel of cs.js ?? []) {
      requiredFiles.push(jsRel);
    }
  }

  for (const rel of requiredFiles) {
    const normalized = rel.replace(/^\.\//, '');
    if (!fileSet.has(normalized)) {
      errors.push(`Manifest references missing file: ${normalized}`);
    }
  }

  const csp = manifest.content_security_policy?.extension_pages ?? '';
  if (csp.includes('unsafe-eval') || /https?:\/\//i.test(csp)) {
    errors.push('content_security_policy.extension_pages must not allow unsafe-eval or remote script origins.');
  }

  if (totalBytes > 20 * 1024 * 1024) {
    warnings.push(`Bundle is large (${(totalBytes / (1024 * 1024)).toFixed(2)} MB); check assets.`);
  }

  if (!fileSet.has('config.json')) {
    warnings.push('config.json not found in dist; extension will use built-in fallback server URL.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    manifest,
    files,
    totalBytes,
    distDir,
  };
}

export function normalizeExtensionWsUrl(rawUrl: string | undefined): string {
  const isProd = process.env.NODE_ENV === 'production';
  const fallback = isProd ? '' : 'ws://localhost:3000/ws';
  if (!rawUrl) return fallback;
  const trimmed = rawUrl.trim();
  if (!trimmed) return fallback;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:') parsed.protocol = 'ws:';
    if (parsed.protocol === 'https:') parsed.protocol = 'wss:';
    if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') return fallback;
    if (isProd && parsed.protocol !== 'wss:') return '';
    if (!parsed.pathname || parsed.pathname === '/') {
      parsed.pathname = '/ws';
    }
    return parsed.toString();
  } catch {
    return fallback;
  }
}

export async function buildExtensionDist(opts?: {
  rootDir?: string;
  defaultServerUrl?: string;
}): Promise<ExtensionValidationResult> {
  const dirs = resolveExtensionDirs(opts?.rootDir);
  const viteBin = path.join(dirs.rootDir, 'node_modules', 'vite', 'bin', 'vite.js');
  const configPath = path.join(dirs.extensionDir, 'vite.config.ts');
  const normalizedWs = normalizeExtensionWsUrl(
    opts?.defaultServerUrl ?? process.env.VITE_EXTENSION_WS_URL ?? process.env.EXTENSION_WS_URL ?? process.env.APP_URL
  );

  await execFileAsync(process.execPath, [viteBin, 'build', dirs.extensionDir, '--config', configPath], {
    cwd: dirs.rootDir,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      VITE_EXTENSION_WS_URL: normalizedWs,
      EXTENSION_WS_URL: normalizedWs,
    },
  });

  return validateExtensionBundle(dirs.distDir);
}

export async function packageExtensionZip(opts?: {
  rootDir?: string;
  defaultServerUrl?: string;
  rebuild?: boolean;
  writeToDisk?: boolean;
  outputPath?: string;
}): Promise<PackagedExtensionArtifact> {
  const dirs = resolveExtensionDirs(opts?.rootDir);
  const manifestPath = path.join(dirs.distDir, 'manifest.json');
  const shouldBuild = Boolean(opts?.rebuild) || !fs.existsSync(manifestPath);

  if (shouldBuild) {
    await buildExtensionDist({
      rootDir: dirs.rootDir,
      defaultServerUrl: opts?.defaultServerUrl,
    });
  }

  const validation = validateExtensionBundle(dirs.distDir);
  if (!validation.valid || !validation.manifest) {
    throw new Error(`Extension bundle validation failed:\n- ${validation.errors.join('\n- ')}`);
  }

  const defaultServerUrl = normalizeExtensionWsUrl(
    opts?.defaultServerUrl ?? process.env.VITE_EXTENSION_WS_URL ?? process.env.EXTENSION_WS_URL ?? process.env.APP_URL
  );

  const entries: ZipEntryInput[] = [];
  for (const file of validation.files) {
    if (file.relativePath === 'config.json') continue;
    const full = path.join(dirs.distDir, file.relativePath);
    const stat = fs.statSync(full);
    entries.push({
      name: file.relativePath,
      data: fs.readFileSync(full),
      mtime: stat.mtime,
    });
  }

  entries.push({
    name: 'config.json',
    data: Buffer.from(JSON.stringify({ defaultServerUrl }, null, 2) + '\n', 'utf8'),
    mtime: new Date(),
  });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  const zipBuffer = createZipArchive(entries);
  const sha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex');
  const version = validation.manifest.version;
  const fileName = `watch-together-extension-v${version}.zip`;

  let outputPath: string | undefined;
  if (opts?.writeToDisk) {
    outputPath = opts.outputPath
      ? path.resolve(dirs.rootDir, opts.outputPath)
      : path.join(dirs.releaseDir, fileName);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, zipBuffer);
    fs.writeFileSync(`${outputPath}.sha256`, `${sha256}  ${path.basename(outputPath)}\n`, 'utf8');
  }

  return {
    fileName,
    version,
    zipBuffer,
    sha256,
    defaultServerUrl,
    validation,
    outputPath,
  };
}

export function getChromeWebStoreConfigStatus(): {
  configured: boolean;
  missingVars: string[];
} {
  const required = [
    'CWS_EXTENSION_ID',
    'CWS_CLIENT_ID',
    'CWS_CLIENT_SECRET',
    'CWS_REFRESH_TOKEN',
  ];
  const missingVars = required.filter((key) => !process.env[key]?.trim());
  return {
    configured: missingVars.length === 0,
    missingVars,
  };
}

export async function publishToChromeWebStore(opts: {
  zipBuffer: Buffer;
  version: string;
  extensionId?: string;
  clientId?: string;
  clientSecret?: string;
  refreshToken?: string;
  publishTarget?: 'default' | 'trustedTesters';
  uploadOnly?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<ChromeWebStorePublishResult> {
  const extensionId = (opts.extensionId ?? process.env.CWS_EXTENSION_ID ?? '').trim();
  const clientId = (opts.clientId ?? process.env.CWS_CLIENT_ID ?? '').trim();
  const clientSecret = (opts.clientSecret ?? process.env.CWS_CLIENT_SECRET ?? '').trim();
  const refreshToken = (opts.refreshToken ?? process.env.CWS_REFRESH_TOKEN ?? '').trim();
  const publishTarget: 'default' | 'trustedTesters' =
    opts.publishTarget ??
    (process.env.CWS_PUBLISH_TARGET === 'trustedTesters' ? 'trustedTesters' : 'default');

  const missing: string[] = [];
  if (!extensionId) missing.push('CWS_EXTENSION_ID');
  if (!clientId) missing.push('CWS_CLIENT_ID');
  if (!clientSecret) missing.push('CWS_CLIENT_SECRET');
  if (!refreshToken) missing.push('CWS_REFRESH_TOKEN');
  if (missing.length > 0) {
    throw new Error(`Missing Chrome Web Store credentials: ${missing.join(', ')}`);
  }

  const fetchFn = opts.fetchImpl ?? fetch;

  // 1. Exchange OAuth2 refresh token for access token
  const tokenRes = await fetchFn('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }).toString(),
  });
  if (!tokenRes.ok) {
    const errBody = await tokenRes.text();
    throw new Error(`OAuth2 token exchange failed (${tokenRes.status}): ${errBody}`);
  }
  const tokenJson = (await tokenRes.json()) as { access_token?: string };
  if (!tokenJson.access_token) {
    throw new Error('OAuth2 token response did not include an access_token.');
  }

  // 2. Upload packaged ZIP to Chrome Web Store
  const uploadRes = await fetchFn(
    `https://www.googleapis.com/upload/chromewebstore/v1.1/items/${encodeURIComponent(extensionId)}`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${tokenJson.access_token}`,
        'x-goog-api-version': '2',
        'Content-Type': 'application/zip',
      },
      body: new Uint8Array(opts.zipBuffer),
    }
  );

  const uploadJson = (await uploadRes.json().catch(() => ({}))) as {
    uploadState?: string;
    itemError?: Array<{ error_code?: string; error_detail?: string }>;
  };

  if (!uploadRes.ok || uploadJson.uploadState !== 'SUCCESS') {
    const details =
      uploadJson.itemError?.map((e) => `${e.error_code ?? 'ERR'}: ${e.error_detail ?? ''}`).join('; ') ||
      `HTTP ${uploadRes.status}`;
    throw new Error(`Chrome Web Store upload failed (${uploadJson.uploadState ?? 'ERROR'}): ${details}`);
  }

  if (opts.uploadOnly) {
    return {
      extensionId,
      version: opts.version,
      uploadState: uploadJson.uploadState,
      published: false,
    };
  }

  // 3. Submit item for publishing
  const publishRes = await fetchFn(
    `https://www.googleapis.com/chromewebstore/v1.1/items/${encodeURIComponent(extensionId)}/publish?publishTarget=${publishTarget}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenJson.access_token}`,
        'x-goog-api-version': '2',
        'Content-Length': '0',
      },
    }
  );

  const publishJson = (await publishRes.json().catch(() => ({}))) as {
    status?: string[];
    statusDetail?: string[];
  };

  if (!publishRes.ok) {
    throw new Error(
      `Chrome Web Store publish failed (${publishRes.status}): ${JSON.stringify(publishJson)}`
    );
  }

  return {
    extensionId,
    version: opts.version,
    uploadState: uploadJson.uploadState,
    published: true,
    publishTarget,
    publishStatus: publishJson.status,
    statusDetail: publishJson.statusDetail,
  };
}
