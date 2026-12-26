/**
 * Vite config for the Activity Island VISUAL HARNESS (design-system phase 2).
 * Builds scripts/island-harness/index.html with the SAME PostCSS/Tailwind chain
 * as the app (postcss.config.js + tailwind.config.ts at the repo root — run
 * this config FROM the repo root) so the compiled CSS is the shipped CSS.
 * Output goes to /tmp/island-dist and is served statically by
 * scripts/island_shots.mjs. Dev-only; excluded from the tsc gate.
 *
 *   cd <repo> && npx vite build --config scripts/island-harness/vite.harness.config.ts
 */
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: here,
  base: './',
  plugins: [react()],
  build: {
    outDir: '/tmp/island-dist',
    emptyOutDir: true,
    target: 'es2020',
    minify: false,
    sourcemap: false,
    rollupOptions: { input: { island: path.join(here, 'index.html'), before: path.join(here, 'before.html') } },
  },
  logLevel: 'warn',
});
