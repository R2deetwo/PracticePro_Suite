/**
 * Vite config for the visual harnesses (design-system 2026-12-26):
 *   scripts/island-harness/{index,before}.html  — Activity Island states + BEFORE
 *   scripts/dark-harness/index.html             — dark-legibility probes + real sheets
 * Builds with the SAME PostCSS/Tailwind chain as the app (postcss.config.js +
 * tailwind.config.ts at the repo root — run this config FROM the repo root).
 * Output goes to /tmp/island-dist and is served statically by the two
 * *_shots.mjs runners. Dev-only; excluded from the tsc gate (scripts/).
 *
 *   cd <repo> && npx vite build --config scripts/island-harness/vite.harness.config.ts
 */
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
// Root = scripts/ so BOTH harness folders can be multi-page inputs (rolldown
// requires every input to live under the root).
const scriptsRoot = path.resolve(here, '..');

export default defineConfig({
  root: scriptsRoot,
  base: './',
  plugins: [react()],
  build: {
    outDir: '/tmp/island-dist',
    emptyOutDir: true,
    target: 'es2020',
    minify: false,
    sourcemap: false,
    rollupOptions: {
      input: {
        island: path.join(here, 'index.html'),
        before: path.join(here, 'before.html'),
        dark: path.join(scriptsRoot, 'dark-harness', 'index.html'),
      },
    },
  },
  logLevel: 'warn',
});
