// Fails (exit code 1) when the production build breaks a speed budget in budgets.json.
// Run after `pnpm build`: `pnpm perf:budget`.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const budgets = JSON.parse(readFileSync(join(root, 'tests/perf/budgets.json'), 'utf8'));
const dist = join(root, 'apps/web/dist');
const assetsDir = join(dist, 'assets');

const kb = (bytes) => bytes / 1024;
const gzipKb = (file) => kb(gzipSync(readFileSync(file)).length);
const rows = [];
let failed = false;

function check(name, actual, limit) {
  const ok = actual <= limit;
  if (!ok) failed = true;
  rows.push({
    check: name,
    actual: `${actual.toFixed(1)} KB`,
    budget: `${limit} KB`,
    result: ok ? 'pass' : 'FAIL',
  });
}

try {
  statSync(assetsDir);
} catch {
  console.error('No build found. Run `pnpm build` first.');
  process.exit(1);
}

// HTML (holds the inline preview image).
check('index.html', kb(statSync(join(dist, 'index.html')).size), budgets.html.indexMaxKb);

// JavaScript: entry chunk plus whichever renderer chunk the device downloads.
const jsFiles = readdirSync(assetsDir).filter((f) => f.endsWith('.js'));
const find = (prefix) => jsFiles.find((f) => f.startsWith(prefix));
const sizeOf = (file) => (file ? gzipKb(join(assetsDir, file)) : 0);

const html = readFileSync(join(dist, 'index.html'), 'utf8');
const entryName = /src="\/assets\/([^"]+\.js)"/.exec(html)?.[1];
const entry = sizeOf(entryName);
const webgl = sizeOf(find('three.module-'));
const webgpu = sizeOf(find('three.webgpu-'));
const isContent = (f) => budgets.content.chunkPrefixes.some((prefix) => f.startsWith(prefix));
const shared = jsFiles
  .filter(
    (f) =>
      f !== entryName &&
      !f.startsWith('three.module-') &&
      !f.startsWith('three.webgpu-') &&
      !isContent(f),
  )
  .reduce((sum, f) => sum + sizeOf(f), 0);

const js = budgets.javascript;
check('JS entry (app + 3D core)', entry, js.entryMaxGzipKb);
check('WebGL renderer chunk', webgl, js.webglRendererMaxGzipKb);
check('WebGPU renderer chunk', webgpu, js.webgpuRendererMaxGzipKb);
check('JS total, WebGL path', entry + shared + webgl, js.webglPathTotalMaxGzipKb);
check('JS total, WebGPU path', entry + shared + webgpu, js.webgpuPathTotalMaxGzipKb);

// Structure names: loaded alongside the 3D data, so budgeted on their own.
for (const file of jsFiles.filter(isContent)) {
  check(`Names: ${file.replace(/-[\w-]+\.js$/, '')}`, sizeOf(file), budgets.content.maxGzipKb);
}

// 3D chunks, for every model set that has been built.
const systems = JSON.parse(readFileSync(join(root, 'content/systems.json'), 'utf8')).systems;
const defaultSystems = new Set(systems.filter((s) => s.defaultVisible).map((s) => s.id));
const modelsDir = join(root, budgets.models.dir);
for (const set of readdirSync(modelsDir)) {
  const manifestPath = join(modelsDir, set, 'manifest.json');
  if (!existsSync(manifestPath)) continue;
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const biggest = Math.max(...manifest.chunks.map((c) => c.bytes));
  const defaultLow = manifest.chunks
    .filter((c) => c.lod === 0 && defaultSystems.has(c.system))
    .reduce((sum, c) => sum + c.bytes, 0);
  check(`${set}: largest 3D chunk`, kb(biggest), budgets.models.chunkMaxKb);
  check(
    `${set}: low-detail 3D, default systems`,
    kb(defaultLow),
    budgets.models.defaultLowDetailTotalMaxKb,
  );
}

console.table(rows);
if (failed) {
  console.error('Speed budget exceeded. See tests/perf/budgets.json and ADR 0003.');
  process.exit(1);
}
console.log('All speed budgets pass.');
