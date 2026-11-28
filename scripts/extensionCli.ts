import 'dotenv/config';
import {
  buildExtensionDist,
  getChromeWebStoreConfigStatus,
  packageExtensionZip,
  publishToChromeWebStore,
  resolveExtensionDirs,
  validateExtensionBundle,
} from '../server/src/extensionPublisher.ts';

function parseArgs(argv: string[]): {
  command: 'build' | 'validate' | 'package' | 'publish';
  wsUrl?: string;
  outPath?: string;
  uploadOnly: boolean;
  trustedTesters: boolean;
  dryRun: boolean;
} {
  const cmdRaw = argv[0] || 'package';
  const command =
    cmdRaw === 'build' || cmdRaw === 'validate' || cmdRaw === 'package' || cmdRaw === 'publish'
      ? cmdRaw
      : 'package';

  let wsUrl: string | undefined;
  let outPath: string | undefined;
  let uploadOnly = false;
  let trustedTesters = false;
  let dryRun = false;

  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--ws' && argv[i + 1]) {
      wsUrl = argv[++i];
    } else if (arg.startsWith('--ws=')) {
      wsUrl = arg.slice(5);
    } else if (arg === '--out' && argv[i + 1]) {
      outPath = argv[++i];
    } else if (arg.startsWith('--out=')) {
      outPath = arg.slice(6);
    } else if (arg === '--upload-only') {
      uploadOnly = true;
    } else if (arg === '--trusted-testers') {
      trustedTesters = true;
    } else if (arg === '--dry-run') {
      dryRun = true;
    }
  }

  return { command, wsUrl, outPath, uploadOnly, trustedTesters, dryRun };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const dirs = resolveExtensionDirs();

  if (args.command === 'build') {
    const validation = await buildExtensionDist({ defaultServerUrl: args.wsUrl });
    console.log(
      `Built Watch Together extension v${validation.manifest?.version ?? '?'} (${validation.files.length} files, ${(validation.totalBytes / 1024).toFixed(1)} KB) -> ${dirs.distDir}`
    );
    if (!validation.valid) {
      console.error('Validation errors:', validation.errors);
      process.exitCode = 1;
    }
    return;
  }

  if (args.command === 'validate') {
    const validation = validateExtensionBundle(dirs.distDir);
    console.log(
      JSON.stringify(
        {
          valid: validation.valid,
          version: validation.manifest?.version ?? null,
          fileCount: validation.files.length,
          totalBytes: validation.totalBytes,
          errors: validation.errors,
          warnings: validation.warnings,
        },
        null,
        2
      )
    );
    if (!validation.valid) {
      process.exitCode = 1;
    }
    return;
  }

  const artifact = await packageExtensionZip({
    defaultServerUrl: args.wsUrl,
    rebuild: true,
    writeToDisk: true,
    outputPath: args.outPath,
  });

  console.log(
    `Packaged ${artifact.fileName} (${(artifact.zipBuffer.length / 1024).toFixed(1)} KB, sha256=${artifact.sha256})`
  );
  console.log(`Output: ${artifact.outputPath}`);
  console.log(`Default sync endpoint: ${artifact.defaultServerUrl}`);

  if (args.command === 'package') {
    return;
  }

  const cwsStatus = getChromeWebStoreConfigStatus();
  if (args.dryRun || !cwsStatus.configured) {
    console.log(
      cwsStatus.configured
        ? 'Dry run complete — Chrome Web Store credentials are present and ZIP passed MV3 validation.'
        : `Dry run / skipped store upload — set ${cwsStatus.missingVars.join(', ')} to upload automatically, or upload ${artifact.outputPath} in the Chrome Web Store Developer Dashboard.`
    );
    if (!args.dryRun && !cwsStatus.configured) {
      process.exitCode = 1;
    }
    return;
  }

  const result = await publishToChromeWebStore({
    zipBuffer: artifact.zipBuffer,
    version: artifact.version,
    publishTarget: args.trustedTesters ? 'trustedTesters' : 'default',
    uploadOnly: args.uploadOnly,
  });

  console.log('Chrome Web Store publish result:', JSON.stringify(result, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
