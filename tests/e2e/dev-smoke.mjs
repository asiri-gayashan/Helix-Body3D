// Smoke check for `pnpm dev`: the dev server resolves the workspace packages from source
// (aliases in apps/web/vite.config.ts), which the production e2e tests never exercise.
// Starts Vite in dev mode, requests the app's entry module, then loads the page in Chrome and
// waits until the 3D model is on screen. Usage: `pnpm test:dev` (CHROME_PATH optional).

import { spawn } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const port = 5179;
const base = `http://localhost:${port}`;

const server = spawn(
  'pnpm',
  ['--filter', '@helix/web', 'exec', 'vite', '--port', String(port), '--strictPort'],
  { cwd: root, stdio: 'ignore', detached: true },
);
const stop = () => {
  try {
    process.kill(-server.pid, 'SIGTERM');
  } catch {
    // already gone
  }
};

let failed = false;
try {
  const end = Date.now() + 30_000;
  for (;;) {
    try {
      if ((await fetch(base)).ok) break;
    } catch {
      // not up yet
    }
    if (Date.now() > end) throw new Error('The dev server did not start');
    await new Promise((r) => setTimeout(r, 250));
  }

  // The entry and the start-up module must transform (a bad alias fails here with HTTP 500).
  for (const path of ['/src/main.tsx', '/src/start-downloads.ts']) {
    const response = await fetch(base + path);
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  }

  const browser = await chromium.launch({
    ...(process.env['CHROME_PATH'] ? { executablePath: process.env['CHROME_PATH'] } : {}),
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(base);
    await page.waitForSelector('html[data-interactive=true]', {
      timeout: 30_000,
      state: 'attached',
    });
    if (errors.length) throw new Error(`Page errors: ${errors.join('; ')}`);
    console.log('Dev server smoke check passed: the model is on screen.');
  } finally {
    await browser.close();
  }
} catch (error) {
  failed = true;
  console.error(`Dev server smoke check failed: ${error instanceof Error ? error.message : error}`);
} finally {
  stop();
}
process.exit(failed ? 1 : 0);
