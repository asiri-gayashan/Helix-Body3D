import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Document } from '@gltf-transform/core';
import * as THREE from 'three';
import { buildChunks, createIO, parseInputName } from './build-chunks.mjs';

function sphereDocument(id) {
  const geometry = new THREE.SphereGeometry(0.1, 64, 48);
  const document = new Document();
  const buffer = document.createBuffer();
  const accessor = (type, array) =>
    document.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const primitive = document
    .createPrimitive()
    .setAttribute(
      'POSITION',
      accessor('VEC3', new Float32Array(geometry.attributes.position.array)),
    )
    .setAttribute('NORMAL', accessor('VEC3', new Float32Array(geometry.attributes.normal.array)))
    .setIndices(accessor('SCALAR', new Uint32Array(geometry.index.array)));
  const node = document.createNode(id).setMesh(document.createMesh(id).addPrimitive(primitive));
  document.createScene().addChild(node);
  return document;
}

test('parseInputName reads system and region', () => {
  assert.deepEqual(parseInputName('skeletal__lower-limb.glb'), {
    system: 'skeletal',
    region: 'lower-limb',
    base: 'skeletal-lower-limb',
  });
  assert.deepEqual(parseInputName('muscular__lower-limb__2.glb'), {
    system: 'muscular',
    region: 'lower-limb',
    base: 'muscular-lower-limb-2',
  });
  assert.throws(() => parseInputName('femur.glb'));
});

test('buildChunks writes both detail levels, a smaller lod 0, and a valid manifest', async () => {
  const io = await createIO();
  const inputDir = await mkdtemp(join(tmpdir(), 'helix-in-'));
  const outDir = await mkdtemp(join(tmpdir(), 'helix-out-'));
  try {
    await io.write(join(inputDir, 'skeletal__head-neck.glb'), sphereDocument('FMA:46565'));
    const manifest = await buildChunks({ inputDir, outDir, outRoot: tmpdir(), sources: ['Test'] });

    assert.equal(manifest.chunks.length, 2);
    const lod0 = manifest.chunks.find((c) => c.lod === 0);
    const lod1 = manifest.chunks.find((c) => c.lod === 1);
    assert.ok(lod0.bytes < lod1.bytes, 'low detail must be smaller');
    assert.deepEqual(lod0.structures, ['FMA:46565']);

    const files = await readdir(outDir);
    assert.ok(files.includes('manifest.json'));
    assert.ok(files.includes(lod0.url));

    // The exact ID (with ':') must survive in node extras.
    const written = await io.read(join(outDir, lod0.url));
    const node = written.getRoot().listNodes()[0];
    assert.equal(node.getExtras().structureId, 'FMA:46565');

    const text = await readFile(join(outDir, 'manifest.json'), 'utf8');
    assert.equal(JSON.parse(text).schemaVersion, 1);
    assert.ok(
      !text.includes('\n'),
      'manifest.json is minified (it is on the loading critical path)',
    );
  } finally {
    await rm(inputDir, { recursive: true, force: true });
    await rm(outDir, { recursive: true, force: true });
  }
});

test('buildChunks rejects meshes that are not named with a structure ID', async () => {
  const io = await createIO();
  const inputDir = await mkdtemp(join(tmpdir(), 'helix-in-'));
  const outDir = await mkdtemp(join(tmpdir(), 'helix-out-'));
  try {
    await io.write(join(inputDir, 'skeletal__head-neck.glb'), sphereDocument('Sphere.001'));
    await assert.rejects(
      buildChunks({ inputDir, outDir, outRoot: tmpdir(), sources: ['Test'] }),
      /structure ID/,
    );
  } finally {
    await rm(inputDir, { recursive: true, force: true });
    await rm(outDir, { recursive: true, force: true });
  }
});

test('buildChunks accepts every structure ID form of ADR 0008', async () => {
  const io = await createIO();
  const inputDir = await mkdtemp(join(tmpdir(), 'helix-in-'));
  const outDir = await mkdtemp(join(tmpdir(), 'helix-out-'));
  try {
    await io.write(join(inputDir, 'skeletal__head-neck.glb'), sphereDocument('UBERON:0002113'));
    await io.write(
      join(inputDir, 'skeletal__thorax.glb'),
      sphereDocument('hra-female-left-kidney'),
    );
    const manifest = await buildChunks({ inputDir, outDir, outRoot: tmpdir(), sources: ['Test'] });
    const ids = manifest.chunks.filter((c) => c.lod === 0).flatMap((c) => c.structures);
    assert.deepEqual(ids.sort(), ['UBERON:0002113', 'hra-female-left-kidney']);
    // The exact ID (with ':') must survive in node extras.
    const lod0 = manifest.chunks.find((c) => c.structures[0] === 'UBERON:0002113' && c.lod === 0);
    const written = await io.read(join(outDir, lod0.url));
    assert.equal(written.getRoot().listNodes()[0].getExtras().structureId, 'UBERON:0002113');
  } finally {
    await rm(inputDir, { recursive: true, force: true });
    await rm(outDir, { recursive: true, force: true });
  }
});

test('buildChunks refuses to delete an output folder outside its root', async () => {
  const inputDir = await mkdtemp(join(tmpdir(), 'helix-in-'));
  try {
    await assert.rejects(
      buildChunks({
        inputDir,
        outDir: inputDir,
        outRoot: join(inputDir, 'models'),
        sources: ['T'],
      }),
      /Refusing to delete/,
    );
    assert.equal((await readdir(inputDir)).length, 0, 'nothing deleted or written');
  } finally {
    await rm(inputDir, { recursive: true, force: true });
  }
});
