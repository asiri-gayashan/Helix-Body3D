// One command for the Human Reference Atlas female body: HRA download → chunk inputs →
// compressed chunks. A separate model set from the BodyParts3D male (never mixed).
//
//   pnpm assets:hra-female
//
// Reads  asset-pipeline/raw/hra/                    (only the files hra-female.sha256 lists)
//        asset-pipeline/hra-female.sha256           (checksums of those files; in git)
//        asset-pipeline/hra-female-overrides.json   (human decisions; in git)
// Writes asset-pipeline/out/hra-female-glb/         (intermediate; not in git)
//        apps/web/public/models/hra-female/         (chunks + manifest; not in git, goes to the CDN)
//        content/structures/hra-female.json         (draft names merged with reviewed work; in git)
//        content/structures/hra-female.atlas.json   (hash-free index of the built set; in git)
//        asset-pipeline/reports/hra-female.md       (contents, gaps, sizes and decisions; in git)
//        asset-pipeline/hra-female-last-import.json (what this import generated; in git)
// Everything is built in out/hra-female-stage/ first and published together only when the
// import, the chunk build and the budgets all pass; a failed publish restores the old files.
// Exits non-zero when the import finds a problem or a chunk breaks the speed budgets.

import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildAtlasIndex, checkModelBudgets, formatAtlasIndex } from './atlas.mjs';
import { MODELS_ROOT, assertInside, buildChunks } from './build-chunks.mjs';
import { formatHraReport } from './hra-report.mjs';
import { HRA_FEMALE, SOURCE_CREDIT, importHraFemale } from './import-hra.mjs';

const here = (relative) => fileURLToPath(new URL(relative, import.meta.url));

/**
 * Low detail (lod 0): 10% of triangles, shape error up to 2% of each part's size, as for
 * BodyParts3D. The detailed level (lod 1) is the import itself (already free of invisible
 * detail, see DETAIL in import-hra.mjs).
 */
export const HRA_LOW_DETAIL = { ratio: 0.1, error: 0.02 };

/** The repository paths `pnpm assets:hra-female` uses. */
export const DEFAULT_PATHS = {
  rawDir: here('../raw/hra/'),
  checksumFile: here('../hra-female.sha256'),
  overridesFile: here('../hra-female-overrides.json'),
  outRoot: here('../out/'),
  modelsRoot: MODELS_ROOT,
  modelsDir: join(MODELS_ROOT, HRA_FEMALE.setId),
  contentFile: here('../../content/structures/hra-female.json'),
  atlasFile: here('../../content/structures/hra-female.atlas.json'),
  lastImportFile: here('../hra-female-last-import.json'),
  reportFile: here('../reports/hra-female.md'),
  systemsFile: here('../../content/systems.json'),
  budgetsFile: here('../../tests/perf/budgets.json'),
  maleContentFile: here('../../content/structures/bodyparts3d.json'),
};

/** Copies a file; a missing source is fine (first run), every other error is not. */
async function copyIfPresent(from, to) {
  try {
    await copyFile(from, to);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

/** Renames a file or folder; false when it does not exist. */
async function renameIfPresent(from, to) {
  try {
    await rename(from, to);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

/**
 * Swaps the staged chunk folder and files in. The old folder and files are first moved aside
 * (into the stage), so a failure at any step puts them back as they were.
 */
export async function publish({ stage, chunksDir, modelsDir, files }) {
  const aside = join(stage, 'previous');
  await rm(aside, { recursive: true, force: true });
  await mkdir(aside, { recursive: true });
  const asideModels = join(aside, 'models');
  const done = [];
  try {
    if (await renameIfPresent(modelsDir, asideModels)) {
      done.push(async () => {
        await rm(modelsDir, { recursive: true, force: true });
        await rename(asideModels, modelsDir);
      });
    } else {
      done.push(() => rm(modelsDir, { recursive: true, force: true }));
    }
    await rename(chunksDir, modelsDir);
    for (const [i, [from, to]] of files.entries()) {
      const backup = join(aside, `file-${i}`);
      const had = await copyIfPresent(to, backup);
      done.push(() => (had ? copyFile(backup, to) : rm(to, { force: true })));
      await copyFile(from, to);
    }
  } catch (error) {
    for (const undo of done.reverse()) await undo();
    throw new Error(`Publishing failed; the previous files are restored: ${error.message}`, {
      cause: error,
    });
  }
  await rm(aside, { recursive: true, force: true });
}

/**
 * Import → chunks → atlas index → report → budgets → publish. Returns the import result, the
 * manifest and any budget problems (nothing is published when there are any). Throws, with
 * nothing published, when the import or the chunk build fails.
 */
export async function runHraFemale(paths = DEFAULT_PATHS, log = console.log) {
  const p = { ...DEFAULT_PATHS, ...paths };
  assertInside(p.modelsDir, p.modelsRoot);
  const stage = join(p.outRoot, 'hra-female-stage');
  await rm(stage, { recursive: true, force: true });
  await mkdir(stage, { recursive: true });
  const staged = (name) => join(stage, name);
  // The merge keeps reviewed work: start from the published content and import record.
  await copyIfPresent(p.contentFile, staged('content.json'));
  await copyIfPresent(p.lastImportFile, staged('last-import.json'));
  const imported = await importHraFemale({
    rawDir: p.rawDir,
    checksumFile: p.checksumFile,
    overridesFile: p.overridesFile,
    glbDir: join(p.outRoot, 'hra-female-glb'),
    outRoot: p.outRoot,
    contentFile: staged('content.json'),
    lastImportFile: staged('last-import.json'),
    log,
  });
  log(
    `Imported ${imported.structures.length} structures from ${imported.nodes.length} mesh nodes ` +
      `(${imported.skipped.length} excluded) into ${imported.groups.length} groups`,
  );
  const manifest = await buildChunks({
    inputDir: join(p.outRoot, 'hra-female-glb'),
    outDir: staged('chunks'),
    outRoot: stage,
    sources: [SOURCE_CREDIT],
    lowDetail: HRA_LOW_DETAIL,
  });
  const atlas = {
    ...buildAtlasIndex(manifest, { source: 'Human Reference Atlas v2.5, united female v1.10' }),
    $comment:
      'Generated by pnpm assets:hra-female. Hash-free index of the built HRA female set, checked in CI. Do not edit by hand.',
  };
  const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));
  const { systems } = await readJson(p.systemsFile);
  const budgets = await readJson(p.budgetsFile);
  const { defaultLowDetailKb, problems } = checkModelBudgets(manifest, budgets, systems);
  let male = [];
  try {
    male = (await readJson(p.maleContentFile)).structures;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await writeFile(
    staged('report.md'),
    formatHraReport(imported, {
      atlas,
      systems,
      budgets,
      defaultLowDetailKb,
      lowDetail: HRA_LOW_DETAIL,
      maleStructures: male,
    }),
  );
  await writeFile(staged('atlas.json'), formatAtlasIndex(atlas));
  if (problems.length === 0) {
    await publish({
      stage,
      chunksDir: staged('chunks'),
      modelsDir: p.modelsDir,
      files: [
        [staged('content.json'), p.contentFile],
        [staged('last-import.json'), p.lastImportFile],
        [staged('atlas.json'), p.atlasFile],
        [staged('report.md'), p.reportFile],
      ],
    });
  }
  return { imported, manifest, atlas, defaultLowDetailKb, problems, stage };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const started = Date.now();
  let run;
  try {
    run = await runHraFemale();
  } catch (error) {
    console.error(`\nFailed (nothing published):\n${error.message}`);
    process.exit(1);
  }
  const { manifest, defaultLowDetailKb, problems, stage } = run;
  const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
  const total = (lod) =>
    manifest.chunks.filter((c) => c.lod === lod).reduce((sum, c) => sum + c.bytes, 0);
  console.table(
    manifest.chunks.map((c) => ({
      chunk: c.id,
      structures: c.structures.length,
      size: kb(c.bytes),
    })),
  );
  const largest = manifest.chunks.reduce((a, b) => (b.bytes > a.bytes ? b : a));
  console.log(`Chunks: ${manifest.chunks.length}; largest ${largest.id} ${kb(largest.bytes)}`);
  console.log(`Low detail, all: ${kb(total(0))} | Detailed, all: ${kb(total(1))}`);
  console.log(`Low detail, default-visible systems: ${defaultLowDetailKb.toFixed(0)} KB`);
  console.log(`Done in ${((Date.now() - started) / 1000).toFixed(0)} s`);
  if (problems.length > 0) {
    console.error(`\nSpeed budgets broken (nothing published):\n  - ${problems.join('\n  - ')}`);
    console.error(`The unpublished report is in ${stage}/report.md`);
    process.exit(1);
  }
  console.log('Published the chunks, content file, atlas index and report');
}
