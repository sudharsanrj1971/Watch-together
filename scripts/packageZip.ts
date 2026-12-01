import fs from 'node:fs';
import path from 'node:path';
import { packageExtensionZip, resolveExtensionDirs } from '../server/src/extensionPublisher.ts';

async function main() {
  const dirs = resolveExtensionDirs();
  const manifestPath = path.join(dirs.extensionDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    console.error('Error: extension/manifest.json not found.');
    process.exit(1);
  }

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const version = manifest.version;
  const wsUrl = process.env.VITE_EXTENSION_WS_URL || process.env.EXTENSION_WS_URL;
  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) {
    if (!wsUrl || !wsUrl.trim().startsWith('wss://')) {
      console.error('Error: Set VITE_EXTENSION_WS_URL to your deployed wss:// server before building a release.');
      process.exit(1);
    }
  }

  const artifact = await packageExtensionZip({
    defaultServerUrl: wsUrl,
    rebuild: false,
    writeToDisk: true,
  });

  console.log(`Packaged ${artifact.fileName} (${(artifact.zipBuffer.length / 1024).toFixed(1)} KB, sha256=${artifact.sha256})`);
  console.log(`Output: ${artifact.outputPath}`);
  if (artifact.defaultServerUrl) {
    console.log(`Sync server endpoint: ${artifact.defaultServerUrl}`);
  }
}

main().catch((err) => {
  console.error('Packaging failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
