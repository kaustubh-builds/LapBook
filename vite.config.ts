import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Vite configuration for LapBook (Tauri v2 + React + TypeScript + Tailwind v4).
 *
 * Key Tauri v2 settings:
 * - `clearScreen: false` prevents Vite from hiding Rust compiler warnings/errors.
 * - Fixed port 1420 with `strictPort: true` matches `build.devUrl` in `tauri.conf.json`.
 * - `TAURI_ENV_*` prefix exposes Tauri environment variables safely to client code.
 */
export default defineConfig({
  plugins: [react(), tailwindcss()],

  // Keep Tauri CLI output visible in the terminal during `npm run tauri dev`
  clearScreen: false,

  server: {
    port: 1420,
    strictPort: true,
    // Ignore Tauri Rust source files so Vite doesn't trigger pointless HMR reloads
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },

  // Relative base ensures assets and bundled offline @fontsource fonts resolve inside Tauri
  base: './',

  envPrefix: ['VITE_', 'TAURI_ENV_'],

  build: {
    // WebView2 (Chromium) supports modern ES targets cleanly, minimizing bundle size
    target: 'es2021',
    // Produce compact, clean production assets for low RAM footprint
    minify: 'esbuild',
    sourcemap: false,
    // Keep offline handwriting fonts cleanly chunked inside dist/assets
    assetsInlineLimit: 4096,
  },
});
