// Checks the real content files in /content and the demo asset manifest against the schemas.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AssetManifestSchema,
  StructureFileSchema,
  SystemsFileSchema,
  assertUniqueIds,
  type Structure,
} from './index.js';

const repoRoot = join(import.meta.dirname, '..', '..', '..');
const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

const structureDir = join(repoRoot, 'content', 'structures');
// `*.atlas.json` files are indexes of built atlases, not structure files (checked below).
const isAtlasIndex = (file: string): boolean => file.endsWith('.atlas.json');
const structures: Structure[] = readdirSync(structureDir)
  .filter((file) => file.endsWith('.json') && !isAtlasIndex(file))
  .flatMap((file) => StructureFileSchema.parse(readJson(join(structureDir, file))).structures);

describe('content files', () => {
  it('systems.json is valid', () => {
    const { systems } = SystemsFileSchema.parse(
      readJson(join(repoRoot, 'content', 'systems.json')),
    );
    expect(systems.length).toBeGreaterThan(0);
  });

  it('every structure is valid and has a unique ID', () => {
    expect(structures.length).toBeGreaterThan(0);
    assertUniqueIds(structures);
  });

  it('agents never mark demo content as approved', () => {
    const approvedDemo = structures.filter(
      (s) => s.id.startsWith('demo-') && s.review.status === 'approved',
    );
    expect(approvedDemo).toEqual([]);
  });
});

const modelsDir = join(repoRoot, 'apps', 'web', 'public', 'models');
const manifestPaths = existsSync(modelsDir)
  ? readdirSync(modelsDir)
      .map((set) => join(modelsDir, set, 'manifest.json'))
      .filter((path) => existsSync(path))
  : [];

describe.each(manifestPaths)('asset manifest %s', (manifestPath) => {
  const manifest = AssetManifestSchema.parse(readJson(manifestPath));
  const meshIds = new Set(manifest.chunks.flatMap((chunk) => chunk.structures));
  const contentIds = new Set(structures.map((s) => s.id));

  it('every 3D structure has a content entry', () => {
    expect([...meshIds].filter((id) => !contentIds.has(id))).toEqual([]);
  });

  it('every structure is in the system its chunk says', () => {
    const systemOf = new Map(structures.map((s) => [s.id, s.system]));
    const wrong: string[] = [];
    for (const chunk of manifest.chunks) {
      for (const id of chunk.structures) {
        if (systemOf.get(id) !== chunk.system) wrong.push(`${id} in ${chunk.id}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

// The built atlas is git-ignored; its committed, hash-free index lets CI check what ships.
interface AtlasIndex {
  chunks: Record<
    string,
    {
      system: string;
      region: string;
      structureCount: number;
      lowDetailKb: number;
      detailedKb: number;
    }
  >;
  structures: Record<string, string>;
  aliases: Record<string, string>;
}
interface Budgets {
  models: { chunkMaxKb: number; defaultLowDetailTotalMaxKb: number };
}
const atlasPaths = readdirSync(structureDir)
  .filter(isAtlasIndex)
  .map((file) => join(structureDir, file));

describe.each(atlasPaths)('atlas index %s', (atlasPath) => {
  const atlas = readJson(atlasPath) as AtlasIndex;
  const byId = new Map(structures.map((s) => [s.id, s]));
  const budgets = readJson(join(repoRoot, 'tests', 'perf', 'budgets.json')) as Budgets;
  const { systems } = SystemsFileSchema.parse(readJson(join(repoRoot, 'content', 'systems.json')));
  const defaultSystems = new Set(systems.filter((s) => s.defaultVisible).map((s) => s.id));

  it('every indexed structure has a content entry in the same system and region', () => {
    const wrong: string[] = [];
    for (const [id, base] of Object.entries(atlas.structures)) {
      const chunk = atlas.chunks[base];
      const entry = byId.get(id);
      if (!chunk) wrong.push(`${id}: unknown chunk ${base}`);
      else if (!entry) wrong.push(`${id}: no content entry`);
      else if (entry.system !== chunk.system || entry.region !== chunk.region) {
        wrong.push(`${id}: content says ${entry.system}/${entry.region}, chunk ${base}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('chunk structure counts match the index, and aliases point at indexed structures', () => {
    const counts = new Map<string, number>();
    for (const base of Object.values(atlas.structures))
      counts.set(base, (counts.get(base) ?? 0) + 1);
    const wrong = Object.entries(atlas.chunks)
      .filter(([base, c]) => counts.get(base) !== c.structureCount)
      .map(([base]) => base);
    expect(wrong).toEqual([]);
    const badAliases = Object.entries(atlas.aliases).filter(
      ([alias, target]) => !(target in atlas.structures) || alias in atlas.structures,
    );
    expect(badAliases).toEqual([]);
  });

  it('every entry of the matching content file is in the index; aliases have no entry', () => {
    // bodyparts3d.atlas.json indexes bodyparts3d.json.
    const contentFile = atlasPath.replace(/\.atlas\.json$/, '.json');
    const entries = StructureFileSchema.parse(readJson(contentFile)).structures;
    expect(entries.map((s) => s.id).filter((id) => !(id in atlas.structures))).toEqual([]);
    const ids = new Set(entries.map((s) => s.id));
    expect(Object.keys(atlas.aliases).filter((alias) => ids.has(alias))).toEqual([]);
  });

  it('stays within the speed budgets (tests/perf/budgets.json)', () => {
    const chunks = Object.entries(atlas.chunks);
    const tooBig = chunks
      .filter(([, c]) => Math.max(c.lowDetailKb, c.detailedKb) > budgets.models.chunkMaxKb)
      .map(([base]) => base);
    expect(tooBig).toEqual([]);
    const defaultLowKb = chunks
      .filter(([, c]) => defaultSystems.has(c.system as (typeof systems)[number]['id']))
      .reduce((sum, [, c]) => sum + c.lowDetailKb, 0);
    expect(defaultLowKb).toBeGreaterThan(0);
    expect(defaultLowKb).toBeLessThanOrEqual(budgets.models.defaultLowDetailTotalMaxKb);
  });
});
