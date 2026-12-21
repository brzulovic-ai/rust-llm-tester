import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

const project = process.env.PROJECT || 'rust-llm-tester';
const rawBase = (process.env.APP_BASE_PATH || process.env.VITE_BASE || '/').trim();
const base =
  !rawBase || rawBase === '/'
    ? '/'
    : `${rawBase.startsWith('/') ? rawBase : `/${rawBase}`}`.replace(/\/+$/, '') + '/';

export default defineConfig(() => {
  return {
    base,
    plugins: [react(), tailwindcss()],
    build: {
      outDir: 'dist',
      assetsDir: `assets${project}`,
      emptyOutDir: true,
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
