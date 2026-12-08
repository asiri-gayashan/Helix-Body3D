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
const structures: Structure[] = readdirSync(structureDir)
  .filter((file) => file.endsWith('.json'))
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
