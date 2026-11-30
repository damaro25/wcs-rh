import { defineConfig } from 'tsup';

// Main and preload are bundled to CommonJS. The shared package is inlined so the packaged
// app does not depend on the pnpm workspace layout. Native and Electron modules stay external.
export default defineConfig({
  entry: { 'main/index': 'src/main/index.ts', 'preload/index': 'src/preload/index.ts' },
  outDir: 'dist',
  format: ['cjs'],
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  clean: true,
  noExternal: ['@wcs-rh/shared', 'zod', 'uuid'],
  external: ['electron', 'better-sqlite3-multiple-ciphers', 'electron-updater'],
});
