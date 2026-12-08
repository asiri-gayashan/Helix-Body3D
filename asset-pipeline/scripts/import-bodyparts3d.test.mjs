import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { zipSync, strToU8 } from 'fflate';
import { createIO } from './build-chunks.mjs';
import {
  classifyRegion,
  classifySystem,
  importBodyParts3D,
  parseObj,
  readTable,
  toStructureId,
} from './import-bodyparts3d.mjs';

test('readTable skips the header and blank lines', () => {
  const rows = readTable('concept id\trepresentation id\ten\r\nFMA24474\tBP1\tleft femur\r\n\r\n');
  assert.deepEqual(rows, [['FMA24474', 'BP1', 'left femur']]);
  assert.equal(toStructureId('FMA24474'), 'FMA:24474');
});

test('parseObj reads the header, positions and fans polygons into triangles', () => {
  const obj = parseObj(
    [
      '# BodyParts3D',
      '# Concept ID: FMA24474',
      '# English name : left femur',
      'v 0 0 0',
      'v 1 0 0',
      'v 1 1 0',
      'v 0 1 0',
      'vn 0 0 1',
      'f 1//1 2//1 3//1 4//1',
    ].join('\n'),
  );
  assert.equal(obj.conceptId, 'FMA24474');
  assert.equal(obj.name, 'left femur');
  assert.equal(obj.positions.length, 12);
  assert.deepEqual(obj.indices, [0, 1, 2, 0, 2, 3]);
});

test('classifySystem uses the nearest ancestor that matches a rule', () => {
  const names = new Map([
    ['FMA1', 'left femur'],
    ['FMA2', 'left biceps brachii'],
    ['FMA3', 'skeletal muscle organ'],
    ['FMA4', 'left vagus nerve'],
    ['FMA5', 'thing'],
  ]);
  const parents = new Map([['FMA2', ['FMA3']]]);
  assert.equal(classifySystem('FMA1', names, parents), 'skeletal');
  assert.equal(classifySystem('FMA2', names, parents), 'muscular');
  assert.equal(classifySystem('FMA4', names, parents), 'nervous');
  assert.equal(classifySystem('FMA5', names, parents), null);
});

test('classifyRegion places structures by height, side and a few name rules', () => {
  const at = (x, y, z, size = 0.05) => ({
    min: [x - size, y - size, z - size],
    max: [x + size, y + size, z + size],
    center: [x, y, z],
  });
  const H = 1.73;
  assert.equal(classifyRegion(at(0, 1.54, 0.03), H, 'skeletal', 'mandible'), 'head-neck');
  assert.equal(classifyRegion(at(0.09, 0.68, 0), H, 'skeletal', 'left femur'), 'lower-limb');
  assert.equal(classifyRegion(at(0.19, 1.26, 0), H, 'skeletal', 'left humerus'), 'upper-limb');
  assert.equal(classifyRegion(at(0.27, 0.74, 0.08), H, 'skeletal', 'phalanx'), 'upper-limb');
  assert.equal(
    classifyRegion(at(0, 1.29, -0.07), H, 'skeletal', 'seventh thoracic vertebra'),
    'back',
  );
  assert.equal(classifyRegion(at(0.05, 1.13, -0.05), H, 'skeletal', 'left twelfth rib'), 'thorax');
  assert.equal(classifyRegion(at(0.04, 1.18, 0.04), H, 'digestive', 'stomach'), 'abdomen');
  assert.equal(classifyRegion(at(0.02, 0.78, 0.05), H, 'reproductive', 'left testis'), 'pelvis');
  assert.equal(classifyRegion(at(0, 0.89, 0), H, 'urinary', 'urinary bladder'), 'pelvis');
  assert.equal(
    classifyRegion({ min: [0, 0, 0], max: [0, 1.7, 0], center: [0, 0.85, 0] }, H, 'integumentary'),
    'whole-body',
  );
});

// A tiny fake BodyParts3D download: two "bones" and a sternum, Z-up, facing -Y, in mm.
function box(concept, name, [cx, cy, cz], size = 20) {
  const lines = [`# Concept ID: ${concept}`, `# English name : ${name}`];
  for (const dz of [-size, size]) {
    for (const [dx, dy] of [
      [-size, -size],
      [size, -size],
      [size, size],
      [-size, size],
    ]) {
      lines.push(`v ${cx + dx} ${cy + dy} ${cz + dz}`);
    }
  }
  lines.push('f 1 2 3 4', 'f 5 6 7 8', 'f 1 2 6 5', 'f 2 3 7 6', 'f 3 4 8 7', 'f 4 1 5 8');
  return lines.join('\n');
}

test('importBodyParts3D converts a small download into chunk inputs and draft content', async () => {
  const raw = await mkdtemp(join(tmpdir(), 'bp3d-raw-'));
  const glbDir = await mkdtemp(join(tmpdir(), 'bp3d-glb-'));
  const contentFile = join(raw, 'content.json');
  try {
    const zip = zipSync({
      'partof_BP3D_4.0_obj_99/FJ1.obj': strToU8(box('FMA24474', 'left femur', [90, 0, 450])),
      'partof_BP3D_4.0_obj_99/FJ2.obj': strToU8(box('FMA24475', 'right femur', [-90, 0, 450])),
      'partof_BP3D_4.0_obj_99/FJ3.obj': strToU8(box('FMA7485', 'sternum', [0, -90, 1300])),
      'partof_BP3D_4.0_obj_99/FJ4.obj': strToU8(
        box('FMA9165', 'seventh thoracic vertebra', [0, 60, 1250]),
      ),
      'partof_BP3D_4.0_obj_99/FJ5.obj': strToU8(box('FMA7088', 'heart', [20, -40, 1650])),
    });
    await writeFile(join(raw, 'partof_BP3D_4.0_obj_99.zip'), zip);

    const result = await importBodyParts3D({ rawDir: raw, glbDir, contentFile, log: () => {} });
    assert.equal(result.structures, 5);

    const files = (await readdir(glbDir)).sort();
    assert.ok(files.includes('skeletal__lower-limb.glb'), files.join(', '));

    // Left femur ends up at +X, Y-up (feet at 0), and keeps its exact ID in extras.
    const io = await createIO();
    const doc = await io.read(join(glbDir, 'skeletal__lower-limb.glb'));
    const left = doc
      .getRoot()
      .listNodes()
      .find((n) => n.getExtras().structureId === 'FMA:24474');
    const position = left.getMesh().listPrimitives()[0].getAttribute('POSITION');
    const [minX] = position.getMin([]);
    assert.ok(minX > 0, 'left side should be at +X');
    assert.ok(position.getMin([])[1] >= 0, 'feet at y = 0');

    const content = JSON.parse(await readFile(contentFile, 'utf8'));
    const femur = content.structures.find((s) => s.id === 'FMA:24474');
    assert.equal(femur.names.en, 'Left femur');
    assert.equal(femur.system, 'skeletal');
    assert.equal(femur.review.status, 'draft');
  } finally {
    await rm(raw, { recursive: true, force: true });
    await rm(glbDir, { recursive: true, force: true });
  }
});
