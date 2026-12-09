// Builds the 3D chunks the viewer loads.
//
// Input:  a folder of GLB files named `<system>__<region>.glb` (for example
//         `skeletal__lower-limb.glb`), or `<system>__<region>__<part>.glb` when a region is
//         split to stay under the 3 MB chunk budget. Each mesh node is named with its
//         structure ID (FMA:<number> or demo-<name>).
// Output: for every input, a low-detail chunk (lod 0) and a detailed chunk (lod 1),
//         meshopt-compressed, named with a content hash, plus manifest.json.
//
// Usage:  node scripts/build-chunks.mjs <inputDir> <outDir> "<source credit>" ["<source credit>" ...]

import { createHash } from 'node:crypto';
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, simplify, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import {
  AssetManifestSchema,
  MAX_CHUNK_BYTES,
  StructureIdSchema,
  checkLodPairs,
} from '@helix/content-schema';

/** Share of triangles kept in the low-detail chunk. */
export const LOW_DETAIL_RATIO = 0.2;
/** Maximum allowed shape error for simplification, as a fraction of mesh size. */
export const LOW_DETAIL_ERROR = 0.01;

/** Built model sets live here; buildChunks only deletes folders inside it. */
export const MODELS_ROOT = fileURLToPath(new URL('../../apps/web/public/models/', import.meta.url));

/** Refuses to delete a folder that is not strictly inside `root`. */
export function assertInside(dir, root) {
  const rel = relative(resolve(root), resolve(dir));
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Refusing to delete ${dir}: it is not inside ${root}`);
  }
}

export async function createIO() {
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
  return new NodeIO()
    .setLogger(new Logger(Logger.Verbosity.WARN))
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.decoder': MeshoptDecoder,
      'meshopt.encoder': MeshoptEncoder,
    });
}

const quiet = new Logger(Logger.Verbosity.WARN);

/** Reads `<system>__<region>` (and an optional `__<part>` number) from a file name. */
export function parseInputName(fileName) {
  const match = /^([a-z-]+)__([a-z-]+)(?:__(\d+))?\.glb$/.exec(basename(fileName));
  if (!match) {
    throw new Error(`Input must be named <system>__<region>[__<part>].glb, got ${fileName}`);
  }
  const [, system, region, part] = match;
  return { system, region, base: part ? `${system}-${region}-${part}` : `${system}-${region}` };
}

/** Collects structure IDs and stores each one in node extras (GLTFLoader strips ':' from names). */
function tagStructures(document, fileName) {
  const ids = [];
  for (const node of document.getRoot().listNodes()) {
    if (!node.getMesh()) continue;
    const id = node.getExtras()?.structureId ?? node.getName();
    // One rule for every model set: the content schema's structure IDs (ADR 0008).
    if (!StructureIdSchema.safeParse(id).success) {
      throw new Error(`${fileName}: mesh node "${node.getName()}" is not a structure ID`);
    }
    node.setExtras({ ...node.getExtras(), structureId: id });
    ids.push(id);
  }
  if (ids.length === 0) throw new Error(`${fileName}: no mesh nodes found`);
  if (new Set(ids).size !== ids.length) throw new Error(`${fileName}: duplicate structure IDs`);
  return ids.sort();
}

async function writeChunk(io, document, outDir, id) {
  const bytes = await io.writeBinary(document);
  if (bytes.byteLength > MAX_CHUNK_BYTES) {
    throw new Error(
      `${id} is ${(bytes.byteLength / 1048576).toFixed(2)} MB; the budget is 3 MB. Split the region.`,
    );
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const url = `${id}.${sha256.slice(0, 10)}.glb`;
  await writeFile(join(outDir, url), bytes);
  return { url, bytes: bytes.byteLength, sha256 };
}

export async function buildChunks({
  inputDir,
  outDir,
  sources,
  lowDetail = { ratio: LOW_DETAIL_RATIO, error: LOW_DETAIL_ERROR },
  outRoot = MODELS_ROOT,
}) {
  assertInside(outDir, outRoot);
  const io = await createIO();
  const files = (await readdir(inputDir)).filter((f) => f.endsWith('.glb')).sort();
  if (files.length === 0) throw new Error(`No .glb files in ${inputDir}`);

  await rm(outDir, { recursive: true, force: true, maxRetries: 3 });
  await mkdir(outDir, { recursive: true });

  const chunks = [];
  for (const file of files) {
    const { system, region, base } = parseInputName(file);

    // Detailed chunk (lod 1): clean up and compress, keep full shape.
    const detailed = (await io.read(join(inputDir, file))).setLogger(quiet);
    const structures = tagStructures(detailed, file);
    await detailed.transform(dedup(), weld(), prune(), meshopt({ encoder: MeshoptEncoder }));
    chunks.push({
      id: `${base}-lod1`,
      system,
      region,
      lod: 1,
      structures,
      ...(await writeChunk(io, detailed, outDir, `${base}-lod1`)),
    });

    // Low-detail chunk (lod 0): fewer triangles so the model is usable within 2 seconds.
    const low = (await io.read(join(inputDir, file))).setLogger(quiet);
    tagStructures(low, file);
    await low.transform(
      dedup(),
      weld(),
      simplify({ simplifier: MeshoptSimplifier, ...lowDetail }),
      prune(),
      meshopt({ encoder: MeshoptEncoder }),
    );
    chunks.push({
      id: `${base}-lod0`,
      system,
      region,
      lod: 0,
      structures,
      ...(await writeChunk(io, low, outDir, `${base}-lod0`)),
    });
  }

  const manifest = AssetManifestSchema.parse({
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    sources,
    chunks,
  });
  const lodProblems = checkLodPairs(manifest);
  if (lodProblems.length > 0) throw new Error(lodProblems.join('\n'));

  // Minified: the manifest is on the loading critical path.
  await writeFile(join(outDir, 'manifest.json'), JSON.stringify(manifest));
  return manifest;
}

function report(manifest) {
  const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
  const total = (lod) =>
    manifest.chunks.filter((c) => c.lod === lod).reduce((sum, c) => sum + c.bytes, 0);
  console.table(manifest.chunks.map((c) => ({ chunk: c.id, size: kb(c.bytes) })));
  console.log(`Low detail total: ${kb(total(0))} | Detailed total: ${kb(total(1))}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [inputDir, outDir, ...sources] = process.argv.slice(2);
  if (!inputDir || !outDir || sources.length === 0) {
    console.error('Usage: node scripts/build-chunks.mjs <inputDir> <outDir> "<source credit>" ...');
    process.exit(1);
  }
  report(await buildChunks({ inputDir, outDir, sources }));
}
