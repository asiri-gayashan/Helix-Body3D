import { describe, expect, it } from 'vitest';
import type { AssetManifest, Chunk } from '@helix/content-schema';
import { planLoadOrder, plannedBytes } from './load-plan.js';

const chunk = (id: string, system: Chunk['system'], lod: 0 | 1, bytes: number): Chunk => ({
  id,
  url: `${id}.glb`,
  bytes,
  sha256: 'a'.repeat(64),
  system,
  region: 'whole-body',
  lod,
  structures: ['demo-x'],
});

const manifest: AssetManifest = {
  schemaVersion: 1,
  generatedAt: '2026-12-03T00:00:00.000Z',
  sources: ['test'],
  chunks: [
    chunk('organs-lod1', 'digestive', 1, 900),
    chunk('bones-lod1', 'skeletal', 1, 800),
    chunk('organs-lod0', 'digestive', 0, 100),
    chunk('bones-lod0-big', 'skeletal', 0, 300),
    chunk('bones-lod0-small', 'skeletal', 0, 200),
  ],
};

const ids = (chunks: Chunk[]) => chunks.map((c) => c.id);

describe('planLoadOrder', () => {
  it('loads all low-detail chunks before any detailed chunk', () => {
    const plan = planLoadOrder(manifest, {
      visibleSystems: ['skeletal', 'digestive'],
      loaded: new Set(),
    });
    expect(ids(plan)).toEqual([
      'bones-lod0-small',
      'bones-lod0-big',
      'organs-lod0',
      'bones-lod1',
      'organs-lod1',
    ]);
  });

  it('respects system priority order', () => {
    const plan = planLoadOrder(manifest, {
      visibleSystems: ['digestive', 'skeletal'],
      loaded: new Set(),
    });
    expect(ids(plan)[0]).toBe('organs-lod0');
  });

  it('never loads hidden systems', () => {
    const plan = planLoadOrder(manifest, { visibleSystems: ['skeletal'], loaded: new Set() });
    expect(plan.every((c) => c.system === 'skeletal')).toBe(true);
  });

  it('skips chunks that are already loaded', () => {
    const plan = planLoadOrder(manifest, {
      visibleSystems: ['skeletal'],
      loaded: new Set(['bones-lod0-small', 'bones-lod0-big']),
    });
    expect(ids(plan)).toEqual(['bones-lod1']);
  });

  it('skips detailed chunks when data saver is on', () => {
    const plan = planLoadOrder(manifest, {
      visibleSystems: ['skeletal', 'digestive'],
      loaded: new Set(),
      saveData: true,
    });
    expect(plan.every((c) => c.lod === 0)).toBe(true);
    expect(plannedBytes(plan)).toBe(600);
  });
});
