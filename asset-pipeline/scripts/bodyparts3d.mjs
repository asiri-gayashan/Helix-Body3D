// One command for the real atlas: BodyParts3D download → chunk inputs → compressed chunks.
//
//   pnpm assets:bodyparts3d
//
// Reads  asset-pipeline/raw/bodyparts3d/          (the official download; not in git)
//        asset-pipeline/bodyparts3d.sha256        (checksums of that download; in git)
//        asset-pipeline/bodyparts3d-overrides.json (human decisions; in git)
// Writes asset-pipeline/out/bodyparts3d-glb/       (intermediate; not in git)
//        apps/web/public/models/bodyparts3d/       (chunks + manifest; not in git, goes to the CDN)
//        content/structures/bodyparts3d.json       (draft names merged with reviewed work; in git)
//        content/structures/bodyparts3d.atlas.json (hash-free index of the built atlas; in git)
//        asset-pipeline/reports/bodyparts3d-duplicates.md (every duplicate and decision; in git)
//        asset-pipeline/reports/bodyparts3d-changes.md    (what the last changing import changed)
//        asset-pipeline/reports/bodyparts3d-decided-by.md (the rule behind every system and region)
//        asset-pipeline/bodyparts3d-last-import.json      (what this import generated; in git)
// Exits non-zero when the import finds a problem or a chunk breaks the speed budgets.

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildAtlasIndex, checkModelBudgets, formatAtlasIndex } from './atlas.mjs';
import { buildChunks } from './build-chunks.mjs';
import {
  SOURCE_CREDIT,
  formatContentChanges,
  hasContentChanges,
  importBodyParts3D,
} from './import-bodyparts3d.mjs';

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const rawDir = path('../raw/bodyparts3d/');
const outRoot = path('../out/');
const glbDir = path('../out/bodyparts3d-glb/');
const outDir = path('../../apps/web/public/models/bodyparts3d/');
const contentFile = path('../../content/structures/bodyparts3d.json');
const atlasFile = path('../../content/structures/bodyparts3d.atlas.json');
const changesFile = path('../reports/bodyparts3d-changes.md');
const decidedByFile = path('../reports/bodyparts3d-decided-by.md');
const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));

const started = Date.now();
let imported;
try {
  imported = await importBodyParts3D({
    rawDir,
    glbDir,
    outRoot,
    contentFile,
    overridesFile: path('../bodyparts3d-overrides.json'),
    checksumFile: path('../bodyparts3d.sha256'),
    reportFile: path('../reports/bodyparts3d-duplicates.md'),
    lastImportFile: path('../bodyparts3d-last-import.json'),
  });
} catch (error) {
  console.error(`\nImport failed:\n${error.message}`);
  process.exit(1);
}
console.log(`Imported ${imported.structures} structures into ${imported.groups.length} groups`);
const changes = imported.contentChanges;
if (hasContentChanges(changes)) {
  await writeFile(
    changesFile,
    formatContentChanges(changes, {
      systemRules: imported.systemRules,
      regionRules: imported.regionRules,
      removedWhy: imported.removedWhy,
    }),
  );
  console.log(
    `Content changes: ${changes.system.length} systems, ${changes.region.length} regions, ` +
      `${changes.name.length} names, ${changes.removed.length} removed, ${changes.added.length} added, ` +
      `${changes.resetToDraft.length} reset to draft, ${changes.keptEdits.length} human edits kept ` +
      '(see reports/bodyparts3d-changes.md)',
  );
} else {
  console.log('Content unchanged');
}
await writeFile(decidedByFile, imported.decidedBy);

// Low detail: 10% of triangles, shape error up to 2% of each part's size. Keeps the default
// view (skeleton) under the 1 MB low-detail budget; detail replaces it in the background.
const manifest = await buildChunks({
  inputDir: glbDir,
  outDir,
  sources: [SOURCE_CREDIT],
  lowDetail: { ratio: 0.1, error: 0.02 },
});
await writeFile(
  atlasFile,
  formatAtlasIndex(
    buildAtlasIndex(manifest, {
      aliases: imported.aliases,
      aliasNames: imported.aliasNames,
      source: 'BodyParts3D 4.0',
    }),
  ),
);

const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
const total = (lod, systems) =>
  manifest.chunks
    .filter((c) => c.lod === lod && (!systems || systems.includes(c.system)))
    .reduce((sum, c) => sum + c.bytes, 0);
console.table(
  manifest.chunks.map((c) => ({ chunk: c.id, structures: c.structures.length, size: kb(c.bytes) })),
);
const largest = manifest.chunks.reduce((a, b) => (b.bytes > a.bytes ? b : a));
console.log(`Chunks: ${manifest.chunks.length}; largest ${largest.id} ${kb(largest.bytes)}`);
console.log(`Low detail, skeletal: ${kb(total(0, ['skeletal']))}`);
console.log(`Low detail, all: ${kb(total(0))} | Detailed, all: ${kb(total(1))}`);

const { defaultLowDetailKb, problems } = checkModelBudgets(
  manifest,
  await readJson(path('../../tests/perf/budgets.json')),
  (await readJson(path('../../content/systems.json'))).systems,
);
console.log(`Low detail, default-visible systems: ${defaultLowDetailKb.toFixed(0)} KB`);
console.log(`Done in ${((Date.now() - started) / 1000).toFixed(0)} s`);
if (problems.length > 0) {
  console.error(`\nSpeed budgets broken:\n  - ${problems.join('\n  - ')}`);
  process.exit(1);
}
