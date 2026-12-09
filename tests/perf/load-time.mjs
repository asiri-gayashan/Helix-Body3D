// Repeatable load-time check (ADR 0007). Not run in CI: CI hardware is not representative.
//
// Loads the production build in Chrome with network and CPU throttling (Chrome DevTools
// Protocol), several times per profile, and reports the median and 75th percentile of
// the three loading marks:
//   preview-visible      the inline preview image (ADR 0003 step 1)
//   model-interactive    the first low-detail chunk is on screen
//   model-lod0-complete  every low-detail chunk of the default systems is on screen ("Full view")
// It fails (exit code 1) when the normal-4G median of model-lod0-complete is over
// budgets.timing.modelInteractiveMs.
//
// Usage (after `pnpm build`):
//   pnpm perf:load                          5 runs per profile, built-in CDN-like server
//   pnpm perf:load --runs 9 --profile normal-4g
//   pnpm perf:load --warmup 0               count the first (cold) run too (default: 1 warm-up run)
//   pnpm perf:load --server vite            serve with `vite preview` (no compression)
//   pnpm perf:load --url https://staging.example.org/
//   pnpm perf:load --waterfall              also print the request waterfall of one run
//   pnpm perf:load --json /tmp/load.json    also write every run as JSON
//   pnpm perf:load --dist /tmp/other-dist     serve another build (A/B comparisons; static server only)
//   pnpm perf:load --compress-models        also Brotli/gzip the .glb chunks (what-if: needs CDN setup)
// Chrome: CHROME_PATH, otherwise Playwright's Chromium.

import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { cpus, loadavg } from 'node:os';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import { chromium } from '@playwright/test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const budgets = JSON.parse(readFileSync(join(root, 'tests/perf/budgets.json'), 'utf8'));

/** Reference profiles (ADR 0007). Throughput in bits per second, latency in ms per request. */
const PROFILES = {
  'normal-4g': {
    label: 'Normal 4G (9 Mbps, 60 ms, CPU 4x)',
    downBps: 9_000_000,
    upBps: 9_000_000,
    latencyMs: 60,
    cpu: 4,
    gate: true,
  },
  'slow-4g': {
    label: 'Slow 4G (1.6 Mbps, 150 ms, CPU 4x)',
    downBps: 1_600_000,
    upBps: 750_000,
    latencyMs: 150,
    cpu: 4,
    gate: false,
  },
};
const VIEWPORT = { width: 412, height: 860 };
const MARKS = ['preview-visible', 'model-interactive', 'model-lod0-complete'];

const { values: args } = parseArgs({
  options: {
    runs: { type: 'string', default: '5' },
    warmup: { type: 'string', default: '1' },
    profile: { type: 'string', default: 'all' },
    server: { type: 'string', default: 'static' },
    url: { type: 'string' },
    port: { type: 'string', default: '4180' },
    waterfall: { type: 'boolean', default: false },
    json: { type: 'string' },
    timeout: { type: 'string', default: '90000' },
    'compress-models': { type: 'boolean', default: false },
    dist: { type: 'string' },
  },
});
const dist = resolve(args.dist ?? join(root, 'apps/web/dist'));
const runs = Math.max(1, Number(args.runs));
const profileIds = args.profile === 'all' ? Object.keys(PROFILES) : args.profile.split(',');
for (const id of profileIds) {
  if (!PROFILES[id]) {
    console.error(`Unknown profile "${id}". Use one of: ${Object.keys(PROFILES).join(', ')}, all.`);
    process.exit(2);
  }
}

// --- Server -------------------------------------------------------------------------------

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.map': 'application/json',
};
/**
 * Text is compressed, as every CDN does by default (ADR 0004). GLB chunks are not, unless
 * --compress-models is given: most CDNs do not compress model/gltf-binary out of the box,
 * although meshopt data shrinks by about half with Brotli (ADR 0007).
 */
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.webmanifest', '.svg', '.map']);
if (args['compress-models']) COMPRESSIBLE.add('.glb');

/**
 * A small static server that behaves like the production CDN (ADR 0004): Brotli or gzip for
 * text, long caching for hashed files. `vite preview` sends everything uncompressed, which
 * would measure about 1 MB of JavaScript and JSON that real visitors never download.
 */
function startStaticServer(port) {
  /** Compressed copies are made once, at the highest level, as a CDN serves them. */
  const compressed = new Map();
  const compressedCopy = (file, encoding) => {
    const key = `${encoding}:${file}`;
    if (!compressed.has(key)) {
      const raw = readFileSync(file);
      compressed.set(
        key,
        encoding === 'br'
          ? brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } })
          : gzipSync(raw, { level: 9 }),
      );
    }
    return compressed.get(key);
  };
  const server = createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    let file = normalize(join(dist, pathname));
    if (!file.startsWith(dist)) {
      res.writeHead(403).end();
      return;
    }
    if (!existsSync(file) || statSync(file).isDirectory()) file = join(dist, 'index.html');
    const ext = extname(file);
    const hashed = /[.-][\w-]{8,}\.\w+$/.test(file) && !file.endsWith('index.html');
    const headers = {
      'Content-Type': TYPES[ext] ?? 'application/octet-stream',
      'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
      Vary: 'Accept-Encoding',
    };
    const accept = String(req.headers['accept-encoding'] ?? '');
    const encoding = !COMPRESSIBLE.has(ext)
      ? null
      : /\bbr\b/.test(accept)
        ? 'br'
        : /\bgzip\b/.test(accept)
          ? 'gzip'
          : null;
    const body = encoding ? compressedCopy(file, encoding) : readFileSync(file);
    if (encoding) headers['Content-Encoding'] = encoding;
    headers['Content-Length'] = body.length;
    res.writeHead(200, headers);
    res.end(body);
  });
  // Compress everything up front, so no request waits for the compressor.
  const walk = (dir) => {
    for (const name of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, name.name);
      if (name.isDirectory()) walk(path);
      else if (COMPRESSIBLE.has(extname(path)) && !path.endsWith('.map')) {
        compressedCopy(path, 'br');
        compressedCopy(path, 'gzip');
      }
    }
  };
  walk(dist);
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok(server)));
}

async function waitForUrl(url, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server did not start at ${url}`);
}

let baseUrl = args.url;
let stopServer = async () => undefined;
if (!baseUrl) {
  if (!existsSync(join(dist, 'index.html'))) {
    console.error('No build found. Run `pnpm build` first.');
    process.exit(1);
  }
  const port = Number(args.port);
  if (args.server === 'vite') {
    const child = spawn(
      'pnpm',
      [
        '--filter',
        '@helix/web',
        'exec',
        'vite',
        'preview',
        '--port',
        String(port),
        '--strictPort',
        // Another preview (for example the e2e tests' one) may be running on its own port.
        '--bypass-lock',
      ],
      { cwd: root, stdio: 'ignore', detached: true },
    );
    stopServer = async () => {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        // already gone
      }
    };
  } else if (args.server === 'static') {
    const server = await startStaticServer(port);
    stopServer = () => new Promise((ok) => server.close(() => ok()));
  } else {
    console.error('--server must be "static" or "vite".');
    process.exit(2);
  }
  baseUrl = `http://${args.server === 'vite' ? 'localhost' : '127.0.0.1'}:${port}/`;
  await waitForUrl(baseUrl, 30_000);
}

// --- Measuring ----------------------------------------------------------------------------

const load = loadavg()[0];
if (load > 1.5) {
  console.warn(
    `Warning: load average is ${load.toFixed(2)} on ${cpus().length} CPUs. Numbers will be slow; wait for an idle machine.`,
  );
}

const browser = await chromium.launch({
  ...(process.env['CHROME_PATH'] ? { executablePath: process.env['CHROME_PATH'] } : {}),
  args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'],
});

async function measureOnce(profile, withWaterfall) {
  // A fresh context per run: empty cache, like a first visit.
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: profile.latencyMs,
    downloadThroughput: profile.downBps / 8,
    uploadThroughput: profile.upBps / 8,
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: profile.cpu });

  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(baseUrl, { waitUntil: 'commit' });
  await page.waitForSelector('html[data-lod0-complete=true]', {
    timeout: Number(args.timeout),
    state: 'attached',
  });
  const result = await page.evaluate((names) => {
    const marks = Object.fromEntries(
      names.map((name) => [name, performance.getEntriesByName(name)[0]?.startTime ?? null]),
    );
    const resources = performance.getEntriesByType('resource').map((r) => ({
      name: r.name,
      start: r.startTime,
      requestStart: r.requestStart,
      responseStart: r.responseStart,
      end: r.responseEnd,
      bytes: r.transferSize,
    }));
    const decodes = performance
      .getEntriesByType('measure')
      .filter((m) => m.name.startsWith('decode '))
      .map((m) => ({ name: m.name, start: m.startTime, end: m.startTime + m.duration }));
    const nav = performance.getEntriesByType('navigation')[0];
    return {
      marks,
      resources,
      decodes,
      html: nav ? { responseStart: nav.responseStart, end: nav.responseEnd } : null,
    };
  }, MARKS);
  await context.close();
  if (errors.length) console.warn('  page errors:', errors.join('; '));
  const bytes = result.resources.reduce((sum, r) => sum + r.bytes, 0);
  return {
    ...result.marks,
    requests: result.resources.length + 1,
    transferKb: bytes / 1024,
    waterfall: withWaterfall ? result : undefined,
  };
}

const quantile = (values, q) => {
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * q;
  const low = Math.floor(index);
  const high = Math.ceil(index);
  return sorted[low] + (sorted[high] - sorted[low]) * (index - low);
};

function printWaterfall(waterfall) {
  const rows = waterfall.resources
    .filter((r) => !r.name.endsWith('.map'))
    .sort((a, b) => a.start - b.start)
    .map((r) => ({
      file: new URL(r.name).pathname.split('/').pop().slice(0, 44),
      'start ms': Math.round(r.start),
      'first byte ms': Math.round(r.responseStart),
      'end ms': Math.round(r.end),
      KB: (r.bytes / 1024).toFixed(1),
    }));
  for (const d of waterfall.decodes) {
    rows.push({
      file: d.name,
      'start ms': Math.round(d.start),
      'first byte ms': '',
      'end ms': Math.round(d.end),
      KB: '',
    });
  }
  for (const [name, time] of Object.entries(waterfall.marks)) {
    rows.push({
      file: `mark: ${name}`,
      'start ms': '',
      'first byte ms': '',
      'end ms': Math.round(time),
      KB: '',
    });
  }
  rows.sort(
    (a, b) => (a['end ms'] === '' ? 0 : a['end ms']) - (b['end ms'] === '' ? 0 : b['end ms']),
  );
  if (waterfall.html) {
    rows.unshift({
      file: '(document)',
      'start ms': 0,
      'first byte ms': Math.round(waterfall.html.responseStart),
      'end ms': Math.round(waterfall.html.end),
      KB: '',
    });
  }
  console.table(rows);
}

const report = {
  url: baseUrl,
  server: args.url ? 'external' : args.server,
  runs,
  date: new Date().toISOString(),
  loadAverage: load,
  profiles: {},
};
const summary = [];
let failed = false;

try {
  for (const id of profileIds) {
    const profile = PROFILES[id];
    console.log(`\n${profile.label}, ${VIEWPORT.width}x${VIEWPORT.height}, ${runs} runs`);
    // Warm-up runs start Chrome's GPU process and the disk cache of the server; not counted.
    for (let i = 0; i < Number(args.warmup); i++) await measureOnce(profile, false);
    const results = [];
    for (let i = 0; i < runs; i++) {
      const result = await measureOnce(profile, args.waterfall && i === 0);
      results.push(result);
      console.log(
        `  run ${i + 1}: preview ${Math.round(result['preview-visible'])} ms, interactive ${Math.round(
          result['model-interactive'],
        )} ms, full view ${Math.round(result['model-lod0-complete'])} ms, ${result.requests} requests, ${result.transferKb.toFixed(0)} KB`,
      );
      if (result.waterfall) printWaterfall(result.waterfall);
    }
    report.profiles[id] = results.map((r) => {
      const { waterfall, ...rest } = r;
      return waterfall ? rest : r;
    });
    for (const mark of MARKS) {
      const values = results.map((r) => r[mark]).filter((v) => v !== null);
      summary.push({
        profile: id,
        mark,
        'median ms': Math.round(quantile(values, 0.5)),
        'p75 ms': Math.round(quantile(values, 0.75)),
        'min ms': Math.round(Math.min(...values)),
        'max ms': Math.round(Math.max(...values)),
      });
    }
    if (profile.gate) {
      const full = quantile(
        results.map((r) => r['model-lod0-complete']),
        0.5,
      );
      const limit = budgets.timing.modelInteractiveMs;
      const ok = full <= limit;
      if (!ok) failed = true;
      console.log(
        `  ${ok ? 'pass' : 'FAIL'}: median full view ${Math.round(full)} ms, budget ${limit} ms`,
      );
    }
  }
} finally {
  await browser.close();
  await stopServer();
}

console.log('');
console.table(summary);
if (args.json) await writeFile(args.json, JSON.stringify({ ...report, summary }, null, 2));
if (failed) {
  console.error('Load time over budget (ADR 0007). See tests/perf/budgets.json.');
  process.exit(1);
}
console.log('Load time within budget.');
