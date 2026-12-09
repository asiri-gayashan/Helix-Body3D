import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildAtlasIndex, checkModelBudgets, formatAtlasIndex } from './atlas.mjs';

const chunk = (id, lod, system, bytes, structures) => ({
  id: `${id}-lod${lod}`,
  url: `${id}-lod${lod}.0123456789.glb`,
  sha256: '0'.repeat(64),
  system,
  region: 'back',
  lod,
  bytes,
  structures,
});
const manifest = {
  chunks: [
    chunk('skeletal-back', 1, 'skeletal', 300 * 1024, ['FMA:20', 'FMA:3']),
    chunk('skeletal-back', 0, 'skeletal', 600 * 1024 + 400, ['FMA:20', 'FMA:3']),
    chunk('muscular-back', 0, 'muscular', 900 * 1024, ['FMA:7']),
    chunk('muscular-back', 1, 'muscular', 3100 * 1024, ['FMA:7']),
  ],
};

test('buildAtlasIndex summarises chunks without hashes, sorted, sizes in KB', () => {
  const index = buildAtlasIndex(manifest, { aliases: { 'FMA:9': 'FMA:3' } });
  assert.deepEqual(Object.keys(index.chunks), ['muscular-back', 'skeletal-back']);
  assert.deepEqual(index.chunks['skeletal-back'], {
    system: 'skeletal',
    region: 'back',
    structureCount: 2,
    lowDetailKb: 600,
    detailedKb: 300,
  });
  assert.deepEqual(Object.keys(index.structures), ['FMA:3', 'FMA:7', 'FMA:20']);
  assert.equal(index.structures['FMA:20'], 'skeletal-back');
  assert.deepEqual(index.aliases, { 'FMA:9': { id: 'FMA:3', names: [] } });
  const named = buildAtlasIndex(manifest, {
    aliases: { 'FMA:9': 'FMA:3', 'FMA:8': { id: 'FMA:7', names: ['Given name'] } },
    aliasNames: { 'FMA:9': 'Celiac trunk', 'FMA:8': 'Ignored' },
  });
  assert.deepEqual(named.aliases, {
    'FMA:8': { id: 'FMA:7', names: ['Given name'] },
    'FMA:9': { id: 'FMA:3', names: ['Celiac trunk'] },
  });
  assert.ok(!JSON.stringify(index).includes('0123456789'), 'no hashes');
});

test('checkModelBudgets checks every chunk and the default-visible low-detail total', () => {
  const budgets = { models: { chunkMaxKb: 3072, defaultLowDetailTotalMaxKb: 1024 } };
  const systems = [
    { id: 'skeletal', defaultVisible: true },
    { id: 'muscular', defaultVisible: false },
  ];
  const result = checkModelBudgets(manifest, budgets, systems);
  assert.ok(Math.abs(result.defaultLowDetailKb - 600.4) < 0.01);
  assert.deepEqual(result.problems, ['muscular-back-lod1 is 3100 KB; the budget is 3072 KB']);
  const allVisible = systems.map((s) => ({ ...s, defaultVisible: true }));
  assert.match(
    checkModelBudgets(manifest, budgets, allVisible).problems[1],
    /Default low-detail total is 1500 KB/,
  );
});

test('formatAtlasIndex lays out short string arrays on one line, as Prettier does', () => {
  const text = formatAtlasIndex({
    aliases: { 'FMA:9': { id: 'FMA:3', names: ['Celiac trunk'] } },
    long: { names: ['x'.repeat(60), 'y'.repeat(60)] },
  });
  assert.match(text, /^ {6}"names": \["Celiac trunk"\]$/m);
  assert.match(text, /"names": \[\n {6}"x{60}",\n/);
  assert.ok(text.endsWith('}\n'));
});
