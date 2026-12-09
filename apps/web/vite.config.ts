import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const source = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig(({ command }) => ({
  plugins: [react()],
  // In dev, read the workspace packages from source so engine edits reload instantly.
  // Production builds use the packages' built output, exactly as CI checks it.
  resolve:
    command === 'serve'
      ? {
          alias: {
            '@helix/engine': source('../../packages/engine/src/index.ts'),
            '@helix/content-schema': source('../../packages/content-schema/src/index.ts'),
          },
        }
      : {},
  build: {
    target: 'es2022',
    sourcemap: true,
    // Lets tests/perf/check-budgets.mjs sum only the files a visitor really downloads.
    manifest: true,
    // Real size limits are enforced by tests/perf/budgets.json (gzip), not Vite's warning.
    chunkSizeWarningLimit: 700,
  },
  server: {
    port: 5173,
  },
}));
