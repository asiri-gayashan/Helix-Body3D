import { describe, expect, it } from 'vitest';
import {
  AssetManifestSchema,
  MAX_CHUNK_BYTES,
  StructureIdSchema,
  StructureSchema,
  assertUniqueIds,
  checkLodPairs,
  releaseBlockers,
  type AssetManifest,
  type Structure,
} from './index.js';

const draft: Structure = {
  id: 'demo-femur-left',
  names: { en: 'Femur (demo shape)', la: 'Femur' },
  system: 'skeletal',
  region: 'lower-limb',
  description: 'Placeholder shape.',
  sources: [],
  review: { status: 'draft' },
};

const chunk = (lod: 0 | 1, structures: string[]) => ({
  id: `skeletal-lower-limb-lod${lod}`,
  url: `skeletal-lower-limb-lod${lod}.abc123.glb`,
  bytes: 1000,
  sha256: 'a'.repeat(64),
  system: 'skeletal' as const,
  region: 'lower-limb' as const,
  lod,
  structures,
});

describe('StructureSchema: approved entries', () => {
  const approved = { status: 'approved' as const, reviewer: 'Dr. A', date: '2026-01-01' };

  it('accepts an approved structure with a Latin name and description', () => {
    expect(StructureSchema.safeParse({ ...draft, review: approved }).success).toBe(true);
  });

  it('rejects an approved structure without a Latin name', () => {
    const result = StructureSchema.safeParse({
      ...draft,
      names: { en: 'Femur' },
      review: approved,
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['names', 'la']);
  });

  it('rejects an approved structure without a description', () => {
    const rest: Record<string, unknown> = { ...draft, review: approved };
    delete rest['description'];
    const result = StructureSchema.safeParse(rest);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['description']);
  });

  it('still allows drafts without a Latin name or description', () => {
    const rest: Record<string, unknown> = { ...draft, names: { en: 'Femur' } };
    delete rest['description'];
    expect(StructureSchema.safeParse(rest).success).toBe(true);
  });
});

describe('StructureSchema', () => {
  it('accepts FMA and demo IDs', () => {
    expect(StructureSchema.parse(draft).id).toBe('demo-femur-left');
    expect(StructureSchema.parse({ ...draft, id: 'FMA:9611' }).id).toBe('FMA:9611');
  });

  it('accepts the ID forms of ADR 0008', () => {
    for (const id of [
      'FMA:9611',
      'UBERON:0002097',
      'UBERON:7500033',
      'hra-female-allen-head-of-caudate-l',
      'hra-female-ilium-compact-bone-r',
      'demo-x',
    ]) {
      expect(StructureIdSchema.parse(id)).toBe(id);
    }
  });

  it('rejects other ID formats', () => {
    expect(() => StructureSchema.parse({ ...draft, id: 'femur' })).toThrow();
    for (const id of [
      'FMA:',
      'fma:9611',
      'FMA:96a',
      'FMA:0329299',
      'UBERON:123',
      'UBERON:00020970',
      'UBERON:',
      'UBERON_0002097',
      'uberon:0002097',
      'hra-female-',
      'hra-female-Skin',
      'hra-female-skin_l',
      'hra-female--skin',
      'hra-female-skin-',
      'hra-male-skin',
      'bodyparts3d-femur',
      'VH_F_skin',
      ' FMA:9611',
    ]) {
      expect(StructureIdSchema.safeParse(id).success, id).toBe(false);
    }
  });

  it('requires a reviewer and date for approved content', () => {
    expect(() => StructureSchema.parse({ ...draft, review: { status: 'approved' } })).toThrow();
    expect(
      StructureSchema.parse({
        ...draft,
        review: { status: 'approved', reviewer: 'Dr. A', date: '2026-12-03' },
      }).review.status,
    ).toBe('approved');
  });
});

describe('content checks', () => {
  it('finds duplicate IDs', () => {
    expect(() => assertUniqueIds([draft, draft])).toThrow(/Duplicate/);
  });

  it('blocks release of unreviewed or unsourced content', () => {
    expect(releaseBlockers([draft])).toHaveLength(2);
  });

  it('allows drafts without a Latin name or description, but blocks their release', () => {
    const withoutDescription: Structure = {
      id: draft.id,
      names: { en: 'Left femur' },
      system: 'skeletal',
      region: 'lower-limb',
      sources: [],
      review: { status: 'draft' },
    };
    expect(StructureSchema.parse(withoutDescription).names.la).toBeUndefined();
    expect(releaseBlockers([withoutDescription])).toEqual([
      'demo-femur-left: not approved by the anatomy expert',
      'demo-femur-left: no source cited',
      'demo-femur-left: no Latin name',
      'demo-femur-left: no description',
    ]);
  });
});

describe('AssetManifestSchema', () => {
  const manifest: AssetManifest = {
    schemaVersion: 1,
    generatedAt: '2026-12-03T00:00:00.000Z',
    sources: ['Demo shapes'],
    chunks: [chunk(0, ['demo-femur-left']), chunk(1, ['demo-femur-left'])],
  };

  it('accepts a valid manifest', () => {
    expect(AssetManifestSchema.parse(manifest).chunks).toHaveLength(2);
  });

  it('enforces the 3 MB chunk budget', () => {
    const big = {
      ...manifest,
      chunks: [{ ...chunk(0, ['demo-femur-left']), bytes: MAX_CHUNK_BYTES + 1 }],
    };
    expect(() => AssetManifestSchema.parse(big)).toThrow();
  });

  it('flags detail levels that hold different structures', () => {
    const bad = {
      ...manifest,
      chunks: [chunk(0, ['demo-femur-left']), chunk(1, ['demo-femur-right'])],
    };
    expect(checkLodPairs(bad)).toHaveLength(1);
    expect(checkLodPairs(manifest)).toHaveLength(0);
  });

  it('requires both detail levels for every chunk, including split parts', () => {
    const part = (lod: 0 | 1) => ({
      ...chunk(lod, ['FMA:1']),
      id: `muscular-lower-limb-2-lod${lod}`,
    });
    expect(checkLodPairs({ ...manifest, chunks: [...manifest.chunks, part(0)] })).toEqual([
      'muscular-lower-limb-2: needs both detail levels',
    ]);
    expect(
      checkLodPairs({ ...manifest, chunks: [...manifest.chunks, part(0), part(1)] }),
    ).toHaveLength(0);
  });
});
