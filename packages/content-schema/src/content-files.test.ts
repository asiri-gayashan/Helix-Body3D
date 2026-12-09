// Checks the real content files in /content and every built model set against the schemas.
// A model set is `content/structures/<set>.json` (names), `content/structures/<set>.atlas.json`
// (hash-free index of the built chunks, in git) and `apps/web/public/models/<set>/` (chunks,
// not in git). Structure IDs are unique within a set; two sets may share an FMA ID (the
// BodyParts3D male and the HRA female both have the left femur), as the app loads one set.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AssetManifestSchema,
  MODEL_SET_ID_PREFIXES,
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
/** Content entries per model set (`bodyparts3d`, `demo`, `hra-female`, ...). */
const contentBySet = new Map<string, Structure[]>(
  readdirSync(structureDir)
    .filter((file) => file.endsWith('.json') && !isAtlasIndex(file))
    .sort()
    .map((file) => [
      file.replace(/\.json$/, ''),
      StructureFileSchema.parse(readJson(join(structureDir, file))).structures,
    ]),
);
const structures: Structure[] = [...contentBySet.values()].flat();

describe('content files', () => {
  it('systems.json is valid', () => {
    const { systems } = SystemsFileSchema.parse(
      readJson(join(repoRoot, 'content', 'systems.json')),
    );
    expect(systems.length).toBeGreaterThan(0);
  });

  it('every structure is valid and has a unique ID within its model set', () => {
    expect(structures.length).toBeGreaterThan(0);
    for (const entries of contentBySet.values()) assertUniqueIds(entries);
  });

  it('set-scoped IDs live in their own model set (`hra-female-x` only in hra-female.json)', () => {
    const wrong: string[] = [];
    for (const [set, entries] of contentBySet) {
      for (const { id } of entries) {
        const prefix = MODEL_SET_ID_PREFIXES.find((p) => id.startsWith(`${p}-`));
        if (prefix && prefix !== set) wrong.push(`${id} in ${set}.json`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('ontology IDs are canonical: FMA without leading zeros, UBERON with 7 digits', () => {
    const wrong = structures
      .map((s) => s.id)
      .filter(
        (id) => /^FMA:0/.test(id) || (id.startsWith('UBERON:') && !/^UBERON:\d{7}$/.test(id)),
      );
    expect(wrong).toEqual([]);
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
  // models/<set>/manifest.json is described by content/structures/<set>.json.
  const set = basename(dirname(manifestPath));
  const entries = contentBySet.get(set) ?? [];
  const contentIds = new Set(entries.map((s) => s.id));

  it('has a content file of the same name', () => {
    expect(contentBySet.has(set)).toBe(true);
  });

  it('every 3D structure has a content entry in its model set', () => {
    expect([...meshIds].filter((id) => !contentIds.has(id))).toEqual([]);
  });

  it('every structure is in the system its chunk says', () => {
    const systemOf = new Map(entries.map((s) => [s.id, s.system]));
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
  source?: string;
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
  /** Alias ID → the structure it resolves to and its English names (used by search). */
  aliases: Record<string, { id: string; names: string[] }>;
}
interface Budgets {
  models: { chunkMaxKb: number; defaultLowDetailTotalMaxKb: number };
}
const atlasPaths = readdirSync(structureDir)
  .filter(isAtlasIndex)
  .map((file) => join(structureDir, file));

describe.each(atlasPaths)('atlas index %s', (atlasPath) => {
  const atlas = readJson(atlasPath) as AtlasIndex;
  // <set>.atlas.json indexes <set>.json (for example hra-female.atlas.json and hra-female.json).
  const set = basename(atlasPath).replace(/\.atlas\.json$/, '');
  const byId = new Map((contentBySet.get(set) ?? []).map((s) => [s.id, s]));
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

  it('chunk structure counts match the index; aliases point at indexed structures and have names', () => {
    const counts = new Map<string, number>();
    for (const base of Object.values(atlas.structures))
      counts.set(base, (counts.get(base) ?? 0) + 1);
    const wrong = Object.entries(atlas.chunks)
      .filter(([base, c]) => counts.get(base) !== c.structureCount)
      .map(([base]) => base);
    expect(wrong).toEqual([]);
    const badAliases = Object.entries(atlas.aliases).filter(
      ([alias, target]) =>
        typeof target?.id !== 'string' ||
        !(target.id in atlas.structures) ||
        alias in atlas.structures ||
        !Array.isArray(target.names) ||
        target.names.length === 0 ||
        target.names.some((n) => typeof n !== 'string' || !n.trim()),
    );
    expect(badAliases).toEqual([]);
  });

  it('has a content file of the same name and names its source', () => {
    expect(contentBySet.has(set)).toBe(true);
    expect(atlas.source).toBeTruthy();
  });

  it('every entry of the matching content file is in the index; aliases have no entry', () => {
    const entries = contentBySet.get(set) ?? [];
    expect(entries.length).toBeGreaterThan(0);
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
