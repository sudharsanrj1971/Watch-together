import fs from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { build as esbuild } from 'esbuild';
import { defineConfig, loadEnv } from 'vite';

function buildContentAndCopyManifest(isProd: boolean, wsUrl: string) {
  return {
    name: 'watch-together-extension-postbuild',
    buildStart() {
      if (isProd) {
        if (!wsUrl || !wsUrl.trim()) {
          throw new Error('Set VITE_EXTENSION_WS_URL to your deployed wss:// server before building a release.');
        }
        const trimmed = wsUrl.trim();
        if (!trimmed.startsWith('wss://')) {
          throw new Error('Set VITE_EXTENSION_WS_URL to your deployed wss:// server before building a release.');
        }
      }
    },
    async closeBundle() {
      const distDir = path.resolve(import.meta.dirname, 'dist');
      const manifestSrc = path.resolve(import.meta.dirname, 'manifest.json');
      if (fs.existsSync(manifestSrc) && fs.existsSync(distDir)) {
        fs.copyFileSync(manifestSrc, path.join(distDir, 'manifest.json'));
      }

      await esbuild({
        entryPoints: [path.resolve(import.meta.dirname, 'src/content/index.ts')],
        bundle: true,
        minify: true,
        format: 'iife',
        target: 'chrome116',
        outfile: path.join(distDir, 'content.js'),
      });

      const defaultServerUrl = wsUrl && wsUrl.trim()
        ? wsUrl.trim()
        : isProd
          ? ''
          : 'ws://localhost:3000/ws';

      fs.writeFileSync(
        path.join(distDir, 'config.json'),
        JSON.stringify({ defaultServerUrl }, null, 2) + '\n',
        'utf8'
      );
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const isProd = process.env.NODE_ENV === 'production';
  const wsUrl = process.env.VITE_EXTENSION_WS_URL || env.VITE_EXTENSION_WS_URL || process.env.EXTENSION_WS_URL || env.EXTENSION_WS_URL || '';

  if (isProd) {
    if (!wsUrl || !wsUrl.trim()) {
      throw new Error('Set VITE_EXTENSION_WS_URL to your deployed wss:// server before building a release.');
    }
    const trimmed = wsUrl.trim();
    if (!trimmed.startsWith('wss://')) {
      throw new Error('Set VITE_EXTENSION_WS_URL to your deployed wss:// server before building a release.');
    }
  }

  return {
    base: './',
    plugins: [react(), tailwindcss(), buildContentAndCopyManifest(isProd, wsUrl)],
  publicDir: 'public',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: {
        sidepanel: path.resolve(import.meta.dirname, 'sidepanel.html'),
        background: path.resolve(import.meta.dirname, 'src/background/index.ts'),
      },
      output: {
        entryFileNames: (chunkInfo) => {
          if (chunkInfo.name === 'background') return 'background.js';
          return 'assets/[name]-[hash].js';
        },
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
};
});
