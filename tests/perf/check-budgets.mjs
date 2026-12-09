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

// JavaScript: only files a visitor downloads, found through Vite's build manifest
// (so stale files left in dist/assets cannot change the numbers).
const manifestFile = join(dist, '.vite/manifest.json');
if (!existsSync(manifestFile)) {
  console.error('No Vite manifest (dist/.vite/manifest.json). Run `pnpm build` first.');
  process.exit(1);
}
const viteManifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
const chunks = Object.values(viteManifest).filter((c) => c.file?.endsWith('.js'));
const sizeOfFile = (file) => gzipKb(join(dist, file));
const entryChunk = chunks.find((c) => c.isEntry);
if (!entryChunk) {
  console.error('The Vite manifest has no entry chunk.');
  process.exit(1);
}
/** The entry plus everything it imports statically (loaded before the app starts). */
const staticFiles = new Set();
const visit = (chunk) => {
  if (!chunk || staticFiles.has(chunk.file)) return;
  staticFiles.add(chunk.file);
  for (const key of chunk.imports ?? []) visit(viteManifest[key]);
};
visit(entryChunk);
const baseName = (file) => file.split('/').pop();
const fileWith = (prefix) => chunks.find((c) => baseName(c.file).startsWith(prefix))?.file;
const entry = sizeOfFile(entryChunk.file);
const shared = [...staticFiles]
  .filter((f) => f !== entryChunk.file)
  .reduce((sum, f) => sum + sizeOfFile(f), 0);
const webglFile = fileWith('three.module-');
const webgpuFile = fileWith('three.webgpu-');
const webgl = webglFile ? sizeOfFile(webglFile) : 0;
const webgpu = webgpuFile ? sizeOfFile(webgpuFile) : 0;
const contentFiles = chunks
  .map((c) => c.file)
  .filter((f) => budgets.content.chunkPrefixes.some((prefix) => baseName(f).startsWith(prefix)));
// A visitor downloads one model set's names, so the largest names chunk counts toward the path.
const namesGzipKb = Math.max(0, ...contentFiles.map(sizeOfFile));

const js = budgets.javascript;
check('JS entry (app + 3D core)', entry, js.entryMaxGzipKb);
check('WebGL renderer chunk', webgl, js.webglRendererMaxGzipKb);
check('WebGPU renderer chunk', webgpu, js.webgpuRendererMaxGzipKb);
check(
  'JS total, WebGL path (with names)',
  entry + shared + namesGzipKb + webgl,
  js.webglPathTotalMaxGzipKb,
);
check(
  'JS total, WebGPU path (with names)',
  entry + shared + namesGzipKb + webgpu,
  js.webgpuPathTotalMaxGzipKb,
);

// Structure names count toward the path totals above (ADR 0003); each file also has its own limit.
for (const file of contentFiles) {
  check(
    `Names: ${baseName(file).replace(/-[\w-]+\.js$/, '')}`,
    sizeOfFile(file),
    budgets.content.maxGzipKb,
  );
}

// 3D chunks, for every model set that has been built.
const systems = JSON.parse(readFileSync(join(root, 'content/systems.json'), 'utf8')).systems;
const flagged = systems.filter((s) => s.defaultVisible).map((s) => s.id);
// Some sets open with other systems (the female body also shows skin, heart and lungs).
const setDefaults = JSON.parse(
  readFileSync(join(root, 'apps/web/src/default-systems.json'), 'utf8'),
);
const modelsDir = join(root, budgets.models.dir);
for (const set of readdirSync(modelsDir)) {
  const manifestPath = join(modelsDir, set, 'manifest.json');
  if (!existsSync(manifestPath)) continue;
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const defaultSystems = new Set(setDefaults[set] ?? flagged);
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
