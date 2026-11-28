import fs from 'node:fs';
import path from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { build as esbuild } from 'esbuild';
import { defineConfig } from 'vite';

function buildContentAndCopyManifest() {
  return {
    name: 'studysync-extension-postbuild',
    async closeBundle() {
      const distDir = path.resolve(import.meta.dirname, 'dist');
      const manifestSrc = path.resolve(import.meta.dirname, 'manifest.json');
      if (fs.existsSync(manifestSrc) && fs.existsSync(distDir)) {
        fs.copyFileSync(manifestSrc, path.join(distDir, 'manifest.json'));
      }

      // Bundle content script as a standalone IIFE (Chrome MV3 content_scripts cannot use ES imports)
      await esbuild({
        entryPoints: [path.resolve(import.meta.dirname, 'src/content/index.ts')],
        bundle: true,
        minify: true,
        format: 'iife',
        target: 'chrome116',
        outfile: path.join(distDir, 'content.js'),
      });

      const defaultServerUrl =
        process.env.VITE_EXTENSION_WS_URL ||
        process.env.EXTENSION_WS_URL ||
        'ws://localhost:3000/ws';
      fs.writeFileSync(
        path.join(distDir, 'config.json'),
        JSON.stringify({ defaultServerUrl }, null, 2) + '\n',
        'utf8'
      );
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), buildContentAndCopyManifest()],
  publicDir: 'public',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: {
        sidepanel: path.resolve(import.meta.dirname, 'sidepanel.html'),
        offscreen: path.resolve(import.meta.dirname, 'offscreen.html'),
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
});
