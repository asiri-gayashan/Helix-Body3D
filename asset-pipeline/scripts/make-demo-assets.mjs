// Generates placeholder "anatomy" shapes and runs them through the real chunk pipeline,
// so the viewer's loading, picking and detail swapping can be built and tested before the
// BodyParts3D and Human Reference Atlas data are processed.
//
// The shapes are NOT anatomy. Their content entries are marked as demo placeholders.

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document } from '@gltf-transform/core';
import * as THREE from 'three';
import { buildChunks, createIO } from './build-chunks.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = resolve(here, '../../apps/web/public/models/demo');

const capsule = (radius, length) => new THREE.CapsuleGeometry(radius, length, 12, 48);
const sphere = (radius) => new THREE.SphereGeometry(radius, 64, 48);
const cylinder = (radius, height) => new THREE.CylinderGeometry(radius, radius, height, 48, 8);
const torus = (radius, tube) => new THREE.TorusGeometry(radius, tube, 32, 96);

/** Places a geometry: scale, then rotate (radians), then move (metres). */
function place(geometry, { at = [0, 0, 0], rotate = [0, 0, 0], scale = [1, 1, 1] } = {}) {
  geometry.scale(...scale);
  geometry.rotateX(rotate[0]);
  geometry.rotateY(rotate[1]);
  geometry.rotateZ(rotate[2]);
  geometry.translate(...at);
  return geometry;
}

// Body roughly 1.75 m tall, standing at the origin, facing +Z.
const DEMO = {
  'skeletal__head-neck': {
    'demo-skull': place(sphere(0.095), { at: [0, 1.62, 0], scale: [0.85, 1, 1.05] }),
  },
  skeletal__back: {
    'demo-vertebral-column': place(cylinder(0.022, 0.62), { at: [0, 1.24, -0.06] }),
  },
  skeletal__thorax: {
    'demo-rib-cage': place(sphere(0.15), { at: [0, 1.3, 0], scale: [1.05, 1.35, 0.75] }),
  },
  skeletal__pelvis: {
    'demo-pelvis': place(torus(0.1, 0.035), { at: [0, 0.95, 0], rotate: [Math.PI / 2.4, 0, 0] }),
  },
  'skeletal__upper-limb': {
    'demo-humerus-left': place(capsule(0.022, 0.26), { at: [0.2, 1.25, 0] }),
    'demo-humerus-right': place(capsule(0.022, 0.26), { at: [-0.2, 1.25, 0] }),
    'demo-radius-left': place(capsule(0.016, 0.22), { at: [0.21, 0.97, 0.02] }),
    'demo-radius-right': place(capsule(0.016, 0.22), { at: [-0.21, 0.97, 0.02] }),
  },
  'skeletal__lower-limb': {
    'demo-femur-left': place(capsule(0.028, 0.38), { at: [0.09, 0.68, 0] }),
    'demo-femur-right': place(capsule(0.028, 0.38), { at: [-0.09, 0.68, 0] }),
    'demo-tibia-left': place(capsule(0.024, 0.34), { at: [0.09, 0.27, 0] }),
    'demo-tibia-right': place(capsule(0.024, 0.34), { at: [-0.09, 0.27, 0] }),
  },
  respiratory__thorax: {
    'demo-lung-left': place(sphere(0.07), { at: [0.07, 1.31, 0.01], scale: [0.85, 1.5, 0.9] }),
    'demo-lung-right': place(sphere(0.07), { at: [-0.07, 1.31, 0.01], scale: [0.95, 1.5, 0.9] }),
  },
  cardiovascular__thorax: {
    'demo-heart': place(sphere(0.055), { at: [0.02, 1.25, 0.04], scale: [1, 1.15, 0.9] }),
  },
};

function toDocument(meshes) {
  const document = new Document();
  const buffer = document.createBuffer();
  const scene = document.createScene('scene');
  for (const [id, geometry] of Object.entries(meshes)) {
    const position = document
      .createAccessor()
      .setType('VEC3')
      .setArray(new Float32Array(geometry.attributes.position.array))
      .setBuffer(buffer);
    const normal = document
      .createAccessor()
      .setType('VEC3')
      .setArray(new Float32Array(geometry.attributes.normal.array))
      .setBuffer(buffer);
    const indices = document
      .createAccessor()
      .setType('SCALAR')
      .setArray(new Uint32Array(geometry.index.array))
      .setBuffer(buffer);
    const primitive = document
      .createPrimitive()
      .setAttribute('POSITION', position)
      .setAttribute('NORMAL', normal)
      .setIndices(indices);
    const mesh = document.createMesh(id).addPrimitive(primitive);
    scene.addChild(document.createNode(id).setMesh(mesh).setExtras({ structureId: id }));
  }
  return document;
}

const io = await createIO();
const rawDir = await mkdtemp(join(tmpdir(), 'helix-demo-'));
try {
  for (const [name, meshes] of Object.entries(DEMO)) {
    await io.write(join(rawDir, `${name}.glb`), toDocument(meshes));
  }
  const manifest = await buildChunks({
    inputDir: rawDir,
    outDir: OUT_DIR,
    sources: ['Helix Body3D demo placeholder shapes (not anatomy)'],
  });
  const kb = (n) => `${(n / 1024).toFixed(1)} KB`;
  console.table(manifest.chunks.map((c) => ({ chunk: c.id, size: kb(c.bytes) })));
  console.log(`Wrote ${manifest.chunks.length} chunks and manifest.json to ${OUT_DIR}`);
} finally {
  await rm(rawDir, { recursive: true, force: true });
}
