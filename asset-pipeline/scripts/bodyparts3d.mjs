// One command for the real atlas: BodyParts3D download → chunk inputs → compressed chunks.
//
//   pnpm assets:bodyparts3d
//
// Reads  asset-pipeline/raw/bodyparts3d/   (the official download; not in git)
// Writes asset-pipeline/out/bodyparts3d-glb/ (intermediate; not in git)
//        apps/web/public/models/bodyparts3d/ (chunks + manifest; not in git, goes to the CDN)
//        content/structures/bodyparts3d.json  (draft names; in git, reviewed like code)

import { fileURLToPath } from 'node:url';
import { buildChunks } from './build-chunks.mjs';
import { SOURCE_CREDIT, importBodyParts3D } from './import-bodyparts3d.mjs';

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const rawDir = path('../raw/bodyparts3d/');
const glbDir = path('../out/bodyparts3d-glb/');
const outDir = path('../../apps/web/public/models/bodyparts3d/');
const contentFile = path('../../content/structures/bodyparts3d.json');

const started = Date.now();
const imported = await importBodyParts3D({ rawDir, glbDir, contentFile });
console.log(`Imported ${imported.structures} structures into ${imported.groups.length} groups`);

// Low detail: 10% of triangles, shape error up to 2% of each part's size. Keeps the default
// view (skeleton) under the 1 MB low-detail budget; detail replaces it in the background.
const manifest = await buildChunks({
  inputDir: glbDir,
  outDir,
  sources: [SOURCE_CREDIT],
  lowDetail: { ratio: 0.1, error: 0.02 },
});
const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
const total = (lod, systems) =>
  manifest.chunks
    .filter((c) => c.lod === lod && (!systems || systems.includes(c.system)))
    .reduce((sum, c) => sum + c.bytes, 0);
console.table(
  manifest.chunks.map((c) => ({ chunk: c.id, structures: c.structures.length, size: kb(c.bytes) })),
);
console.log(`Low detail, skeletal: ${kb(total(0, ['skeletal']))}`);
console.log(`Low detail, all: ${kb(total(0))} | Detailed, all: ${kb(total(1))}`);
console.log(`Done in ${((Date.now() - started) / 1000).toFixed(0)} s`);
