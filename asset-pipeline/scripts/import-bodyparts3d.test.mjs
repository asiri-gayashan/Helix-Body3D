import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { createIO } from './build-chunks.mjs';
import {
  EXPECTED_TEXT_FILES,
  SOURCE,
  SOURCE_CREDIT,
  assertInside,
  checkCuratedRoots,
  checkRawFolder,
  OVERLAP,
  classifyRegion,
  classifySystem,
  computeNormals,
  dedupeElements,
  detectOrientation,
  explainSystem,
  findOverlaps,
  explainRegion,
  formatDecidedBy,
  formatContentChanges,
  geometryHash,
  importBodyParts3D,
  mergeContent,
  mergeVertices,
  mirrorOf,
  parseChecksums,
  parseObj,
  parseOverrides,
  readElementObjs,
  readTable,
  resolveOwner,
  splitByTriangles,
  toStructureId,
  unzipObjs,
  verifyChecksums,
  volumeOverlap,
} from './import-bodyparts3d.mjs';

// ---------------------------------------------------------------------------------------
// Helpers

/** OBJ text of an axis-aligned box (a closed mesh), optionally with a header. */
function box(concept, name, [cx, cy, cz], size = 20, scale = [1, 1, 1]) {
  const lines = [`# Concept ID : ${concept ?? ''}`, `# English name : ${name ?? ''}`];
  for (const dz of [-size, size]) {
    for (const [dx, dy] of [
      [-size, -size],
      [size, -size],
      [size, size],
      [-size, size],
    ]) {
      lines.push(`v ${cx + dx * scale[0]} ${cy + dy * scale[1]} ${cz + dz * scale[2]}`);
    }
  }
  lines.push('f 1 4 3 2', 'f 5 6 7 8', 'f 1 2 6 5', 'f 2 3 7 6', 'f 3 4 8 7', 'f 4 1 5 8');
  return lines.join('\n');
}

const boundsOf = (positions) => {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i++) {
    min[i % 3] = Math.min(min[i % 3], positions[i]);
    max[i % 3] = Math.max(max[i % 3], positions[i]);
  }
  return { min, max, center: min.map((m, k) => (m + max[k]) / 2) };
};

/** An element as the importer holds it, from box() arguments. */
function element(id, concept, ...args) {
  const obj = parseObj(box(concept, 'x', ...args), id);
  return { id, concept, ...obj, bounds: boundsOf(obj.positions), hash: geometryHash(obj) };
}

/** names and trees from [id, name, isA parents, partOf parents] rows. */
function world(rows) {
  const names = new Map();
  const trees = { isA: new Map(), partOf: new Map() };
  for (const [id, name, isA = [], partOf = []] of rows) {
    names.set(id, name);
    if (isA.length) trees.isA.set(id, isA);
    if (partOf.length) trees.partOf.set(id, partOf);
  }
  return { names, trees };
}

// ---------------------------------------------------------------------------------------
// Text, OBJ, zip, checksums

test('readTable skips the header and blank lines', () => {
  const rows = readTable('concept id\trepresentation id\ten\r\nFMA24474\tBP1\tleft femur\r\n\r\n');
  assert.deepEqual(rows, [['FMA24474', 'BP1', 'left femur']]);
  assert.equal(toStructureId('FMA24474'), 'FMA:24474');
});

test('parseObj reads the header, positions and fans polygons into triangles', () => {
  const obj = parseObj(
    [
      '# Build-up logic : FMA 3.0 is_a',
      '# Concept ID : FMA24474',
      '# English name : Left femur',
      'v 0 0 0',
      'v 1 0 0',
      'v 1 1 0',
      'v 0 1 0',
      'vn 0 0 1',
      'f 1//1 2//1 3//1 -1//1',
    ].join('\n'),
  );
  assert.equal(obj.conceptId, 'FMA24474');
  assert.equal(obj.name, 'Left femur');
  assert.equal(obj.positions.length, 12);
  assert.deepEqual(obj.indices, [0, 1, 2, 0, 2, 3]);
});

test('parseObj treats an empty "Concept ID :" line as no concept', () => {
  const obj = parseObj('# Concept ID : \n# English name : \nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3');
  assert.equal(obj.conceptId, null);
  assert.equal(obj.name, null);
});

test('parseObj rejects faces that point at missing vertices, naming the file', () => {
  const base = 'v 0 0 0\nv 1 0 0\nv 0 1 0\n';
  assert.throws(
    () => parseObj(`${base}f 1 2 4`, 'FJ9.obj'),
    /FJ9\.obj:4: face refers to a missing vertex/,
  );
  assert.throws(() => parseObj(`${base}f 1 2 x`, 'FJ9.obj'), /FJ9\.obj/);
  assert.throws(() => parseObj(`${base}f 0 1 2`, 'FJ9.obj'), /missing vertex/);
  assert.throws(() => parseObj(`${base}f 1 2 -9`, 'FJ9.obj'), /missing vertex/);
  assert.throws(() => parseObj('v 0 nope 0', 'FJ9.obj'), /FJ9\.obj:1: vertex/);
});

test('unzipObjs checks declared sizes against the caps before inflating', () => {
  const zip = zipSync({
    'a/FJ1.obj': strToU8('v 0 0 0\n'.repeat(100)), // 800 bytes
    'a/FJ2.obj': strToU8('v 0 0 0\n'.repeat(100)),
    'a/readme.txt': strToU8('not an obj'),
  });
  const files = unzipObjs(zip, 'test.zip', { maxEntryBytes: 1000, maxTotalBytes: 5000 });
  assert.deepEqual(
    files.map(([name]) => name),
    ['a/FJ1.obj', 'a/FJ2.obj'],
  );
  assert.throws(
    () => unzipObjs(zip, 'test.zip', { maxEntryBytes: 500, maxTotalBytes: 5000 }),
    /test\.zip: a\/FJ1\.obj would unpack to 800 bytes; the limit per file is 500/,
  );
  assert.throws(
    () => unzipObjs(zip, 'test.zip', { maxEntryBytes: 1000, maxTotalBytes: 1200 }),
    /more than 1200 bytes/,
  );
});

test('verifyChecksums accepts the recorded download and lists every mismatch', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bp3d-sum-'));
  try {
    await writeFile(join(dir, 'a.txt'), 'hello');
    await writeFile(join(dir, 'b.txt'), 'world');
    const sum = (s) => createHash('sha256').update(s).digest('hex');
    const sums = join(dir, 'sums');
    await writeFile(sums, `# comment\n${sum('hello')}  a.txt\n${sum('world')}  b.txt\n`);
    assert.equal((await verifyChecksums(dir, sums)).size, 2);

    await writeFile(join(dir, 'b.txt'), 'changed');
    await writeFile(sums, `${sum('hello')}  a.txt\n${sum('world')}  b.txt\n${sum('x')}  c.txt\n`);
    await assert.rejects(verifyChecksums(dir, sums), (error) => {
      assert.match(error.message, /b\.txt: expected sha256/);
      assert.match(error.message, /c\.txt: missing/);
      return true;
    });
    assert.throws(() => parseChecksums('not a checksum'), /Bad checksum line/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('assertInside refuses to delete outside the output folder', () => {
  assert.doesNotThrow(() =>
    assertInside('/repo/asset-pipeline/out/glb', '/repo/asset-pipeline/out'),
  );
  assert.throws(
    () => assertInside('/repo/asset-pipeline/out', '/repo/asset-pipeline/out'),
    /Refusing/,
  );
  assert.throws(() => assertInside('/repo/apps', '/repo/asset-pipeline/out'), /Refusing/);
  assert.throws(
    () => assertInside('/repo/asset-pipeline/out/../raw', '/repo/asset-pipeline/out'),
    /Refusing/,
  );
});

// ---------------------------------------------------------------------------------------
// Geometry

test('mergeVertices joins vertices, drops collapsed and repeated triangles', () => {
  // Two copies of one quad (8 vertices), plus a collapsed triangle and a reversed copy.
  const quad = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0];
  const positions = [...quad, ...quad];
  const indices = [
    0,
    1,
    2,
    0,
    2,
    3, // the quad
    5,
    6,
    4, // first triangle again, starting at another corner: a repeat
    4,
    6,
    7, // second triangle again: a repeat
    0,
    0,
    1, // collapsed
    2,
    1,
    0, // first triangle reversed: a back face, kept
  ];
  const merged = mergeVertices(Float32Array.from(positions), indices);
  assert.equal(merged.positions.length, 12, 'four unique vertices');
  assert.deepEqual([...merged.indices], [0, 1, 2, 0, 2, 3, 2, 1, 0]);
  assert.equal(merged.duplicates, 2);
});

test('mergeVertices drops vertices no triangle uses', () => {
  const positions = Float32Array.from([9, 9, 9, 0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const merged = mergeVertices(positions, [1, 2, 3]);
  assert.deepEqual([...merged.positions], [0, 0, 0, 1, 0, 0, 0, 1, 0]);
  assert.deepEqual([...merged.indices], [0, 1, 2]);
});

test('computeNormals gives unit normals facing the winding direction', () => {
  const positions = Float32Array.from([0, 0, 0, 2, 0, 0, 2, 2, 0, 0, 2, 0]);
  const normals = computeNormals(positions, [0, 1, 2, 0, 2, 3]);
  for (let i = 0; i < 4; i++) assert.deepEqual([...normals.slice(i * 3, i * 3 + 3)], [0, 0, 1]);
  // A vertex touched only by a zero-area triangle still gets a unit normal.
  const flat = computeNormals(Float32Array.from([0, 0, 0, 1, 0, 0, 2, 0, 0]), [0, 1, 2]);
  assert.deepEqual([...flat.slice(0, 3)], [0, 1, 0]);
});

test('detectOrientation rotates both source facings and refuses a mirror', () => {
  const part = (name, center) => ({ name, bounds: { center } });
  // Facing -Y, left at +X (BodyParts3D 4.0).
  const minusY = detectOrientation([
    part('left femur', [90, 0, 450]),
    part('right femur', [-90, 0, 450]),
    part('sternum', [0, -90, 1300]),
    part('seventh thoracic vertebra', [0, 60, 1250]),
  ]);
  assert.equal(minusY.frontIsMinusY, true);
  assert.deepEqual(minusY.facing([1, -2, 3]), [1, 3, 2]); // front (−Y) → +Z
  // Facing +Y, left at −X: rotate 180° about the vertical axis.
  const plusY = detectOrientation([
    part('left femur', [-90, 0, 450]),
    part('right femur', [90, 0, 450]),
    part('sternum', [0, 90, 1300]),
    part('seventh thoracic vertebra', [0, -60, 1250]),
  ]);
  assert.equal(plusY.frontIsMinusY, false);
  assert.deepEqual(plusY.facing([-1, 2, 3]), [1, 3, 2]); // left (−X) → +X, front → +Z
  // Facing −Y with left at −X would need a mirror.
  assert.throws(
    () =>
      detectOrientation([
        part('left femur', [-90, 0, 450]),
        part('right femur', [90, 0, 450]),
        part('sternum', [0, -90, 1300]),
        part('seventh thoracic vertebra', [0, 60, 1250]),
      ]),
    /mirrored/,
  );
  assert.throws(() => detectOrientation([part('left femur', [1, 0, 0])]), /orientation/);
});

test('splitByTriangles starts a new part only when the next structure would break the limit', () => {
  const s = (triangles) => ({ indices: { length: triangles * 3 } });
  const sizes = (parts) => parts.map((p) => p.map((x) => x.indices.length / 3));
  assert.deepEqual(sizes(splitByTriangles([s(40), s(60), s(10)], 100)), [[40, 60], [10]]);
  assert.deepEqual(sizes(splitByTriangles([s(150), s(10)], 100)), [[150], [10]]); // oversized alone
  assert.deepEqual(sizes(splitByTriangles([s(100)], 100)), [[100]]);
});

test('volumeOverlap measures shared space, not bounding boxes', () => {
  const a = element('FJ1', 'FMA1', [0, 0, 0]);
  assert.equal(volumeOverlap(a, element('FJ2', 'FMA1', [0, 0, 0])).overlap, 1);
  const bigger = volumeOverlap(a, element('FJ2', 'FMA1', [0, 0, 0], 20, [1.04, 1.04, 1.04]));
  assert.ok(bigger.overlap > 0.85 && bigger.overlap < 0.95, `${bigger.overlap}`);
  assert.equal(bigger.aInB, 1);
  assert.equal(volumeOverlap(a, element('FJ2', 'FMA1', [40, 0, 0])).overlap, 0); // touching
  const half = volumeOverlap(a, element('FJ2', 'FMA1', [20, 0, 0]));
  assert.ok(Math.abs(half.overlap - 1 / 3) < 0.03, `${half.overlap}`);
});

test('dedupeElements keeps one copy, preferring separately modelled files over mirrored pairs', () => {
  const all = new Set(['FJ10', 'FJ10M', 'FJ30', 'FJ31', 'FJ40', 'FJ41']);
  // FJ10M (mirror copy) ≈ FJ30 (separately modelled); FJ40 = FJ41 exactly; FJ31 elsewhere.
  const { kept, dropped } = dedupeElements(
    [
      element('FJ10M', 'FMA1', [100, 0, 0], 20, [1.02, 1, 1]),
      element('FJ30', 'FMA1', [100, 0, 0]),
      element('FJ31', 'FMA1', [-100, 0, 0]),
      element('FJ40', 'FMA1', [0, 300, 0]),
      element('FJ41', 'FMA1', [0, 300, 0]),
    ],
    all,
  );
  assert.deepEqual(
    kept.map((e) => e.id),
    ['FJ30', 'FJ31', 'FJ40'],
  );
  assert.deepEqual(
    dropped.map((d) => [d.element, d.duplicateOf, d.kind]),
    [
      ['FJ41', 'FJ40', 'exact'],
      ['FJ10M', 'FJ30', 'near'],
    ],
  );
});

test('findOverlaps reports one mesh shared by two structures', () => {
  const { shared, partial } = findOverlaps([
    element('FJ1', 'FMA100', [0, 0, 0]),
    element('FJ2', 'FMA200', [0, 0, 0], 20, [1.02, 1, 1]),
    element('FJ3', 'FMA300', [500, 0, 0]),
    element('FJ4', 'FMA400', [512, 0, 0]),
  ]);
  assert.deepEqual(
    shared.map((p) => [p.a.id, p.b.id]),
    [['FJ1', 'FJ2']],
  );
  assert.deepEqual(
    partial.map((p) => [p.a.id, p.b.id]),
    [['FJ3', 'FJ4']],
  );
});

test('findOverlaps: 70% shared space between two structures needs a decision', () => {
  const { shared } = findOverlaps([
    element('FJ1', 'FMA100', [0, 0, 0]),
    element('FJ2', 'FMA200', [7, 0, 0]),
  ]);
  assert.equal(shared.length, 1);
  assert.ok(shared[0].overlap > 0.65 && shared[0].overlap < 0.75, `${shared[0].overlap}`);
  assert.ok(OVERLAP.shared <= 0.65, 'the shared threshold must catch 70% overlaps');
});

test('findOverlaps: a vessel inside a vessel, or a copy inside the same structure, needs a decision', () => {
  const big = (id, concept) => element(id, concept, [0, 0, 0], 40);
  const small = (id, concept) => element(id, concept, [5, 5, 5], 8);
  const vessels = new Set(['FMA1', 'FMA2']);
  const isVessel = (c) => vessels.has(c);
  const { inside } = findOverlaps([big('FJ1', 'FMA1'), small('FJ2', 'FMA2')], isVessel);
  assert.deepEqual(
    inside.map((p) => [p.inner.id, p.outer.id, p.kind, p.inside]),
    [['FJ2', 'FJ1', 'vessel', 1]],
  );
  // An organ around a vessel is fine.
  assert.equal(findOverlaps([big('FJ1', 'FMA9'), small('FJ2', 'FMA2')], isVessel).inside.length, 0);
  // Two meshes of one structure, one inside the other: a partial copy.
  const copy = findOverlaps([big('FJ1', 'FMA9'), small('FJ2', 'FMA9')], isVessel).inside;
  assert.deepEqual(
    copy.map((p) => p.kind),
    ['copy'],
  );
});

// ---------------------------------------------------------------------------------------
// Owners

test('a file without a concept takes its mirror file concept, else the most specific owner', () => {
  // The real FJ1450 case: five owners with 4 elements each; insertion order used to pick the
  // IS-A class "perineal muscle".
  const { names, trees } = world([
    ['FMA9623', 'perineal muscle', ['FMA58274']],
    ['FMA19728', 'superficial perineal muscle', ['FMA9623']],
    ['FMA21930', 'external anal sphincter', ['FMA19728'], ['FMA20347']],
    ['FMA20347', 'anal part of perineum', [], ['FMA9579']],
    ['FMA9579', 'perineum'],
    ['FMA46000', 'left thing'],
  ]);
  const elementsOfConcept = new Map(
    ['FMA9623', 'FMA19728', 'FMA21930', 'FMA20347', 'FMA9579'].map((c) => [
      c,
      new Set(['FJ1450', 'FJ1450M', 'FJ2543', 'FJ2548']),
    ]),
  );
  const conceptsOfElement = new Map([['FJ1450', new Set(elementsOfConcept.keys())]]);
  const context = { conceptsOfElement, elementsOfConcept, names, trees };

  assert.equal(mirrorOf('FJ1450'), 'FJ1450M');
  assert.equal(mirrorOf('FJ1450M'), 'FJ1450');
  const viaMirror = resolveOwner('FJ1450', {
    ...context,
    headerConcept: new Map([['FJ1450M', 'FMA21930']]),
  });
  assert.deepEqual(viaMirror, { concept: 'FMA21930', how: 'mirror FJ1450M' });

  // No mirror (or a mirror naming the other side): the leaf wins the tie.
  for (const headerConcept of [new Map(), new Map([['FJ1450M', 'FMA46000']])]) {
    const owner = resolveOwner('FJ1450', { ...context, headerConcept });
    assert.equal(owner.concept, 'FMA21930');
  }
});

// ---------------------------------------------------------------------------------------
// Systems

/** Real names and ancestor chains from BodyParts3D 4.0 (parts lists and inclusion lists). */
const REAL = world([
  // generic IS-A classes
  ['FMA5022', 'muscle organ'],
  ['FMA5018', 'bone organ'],
  ['FMA50720', 'artery'],
  ['FMA50722', 'region of vascular tree organ'],
  ['FMA86375', 'ligament organ component'],
  ['FMA21496', 'ligament organ'],
  // papillary muscle: part of the heart, named "muscle"
  ['FMA7088', 'heart'],
  ['FMA7166', 'left side of heart', [], ['FMA7088']],
  ['FMA73704', 'wall of left side of heart', [], ['FMA7166']],
  ['FMA268955', 'region of papillary muscle'],
  ['FMA7264', 'lateral papillary muscle of left ventricle', ['FMA268955'], ['FMA73704']],
  // check ligaments: no PART-OF parents
  ['FMA49143', 'check ligament of lateral rectus', ['FMA86375']],
  ['FMA49144', 'check ligament of right lateral rectus', ['FMA49143']],
  // suspensory ligament of the lens: part of the eyeball
  ['FMA54449', 'right eye'],
  ['FMA12514', 'right eyeball', [], ['FMA54449']],
  ['FMA58838', 'suspensory ligament of lens'],
  ['FMA58839', 'suspensory ligament of right lens', ['FMA58838'], ['FMA12514']],
  // laryngeal ligament
  ['FMA55131', 'ligament of larynx', ['FMA25625']],
  ['FMA25625', 'nonskeletal ligament', ['FMA21496']],
  ['FMA72058', 'intrinsic ligament of larynx', ['FMA55131']],
  ['FMA55230', 'thyro-epiglottic ligament', ['FMA72058']],
  // taenia coli: part of the colon, named after muscle
  ['FMA7152', 'alimentary system'],
  ['FMA7201', 'large intestine', [], ['FMA7152']],
  ['FMA14971', 'muscle layer of large intestine', [], ['FMA7201']],
  ['FMA15041', 'taenia coli', ['FMA83563']],
  ['FMA83563', 'subdivision of muscle layer'],
  ['FMA15042', 'taenia mesocolica', ['FMA15041'], ['FMA14971']],
  // a vessel inside an organ root stays cardiovascular
  ['FMA7197', 'liver', [], ['FMA7152']],
  ['FMA70456', 'trunk of right hepatic artery', ['FMA50722'], ['FMA7197']],
  // muscles named after bones stay muscular; laryngeal muscles stay muscular
  ['FMA38507', 'right extensor carpi ulnaris', ['FMA5022']],
  ['FMA46577', 'right posterior crico-arytenoid', ['FMA5022']],
  ['FMA40120', 'flexor retinaculum of right wrist'],
  // skull bones are skeletal
  ['FMA23881', 'skeletal system'],
  ['FMA46565', 'skull', [], ['FMA23881']],
  ['FMA52734', 'right parietal bone', ['FMA5018'], ['FMA46565']],
  ['FMA52748', 'mandible', ['FMA5018']],
  // nothing to go on
  ['FMA1', 'thing'],
]);

test('classifySystem: organ membership beats the structure name (reviewer cases)', () => {
  const { names, trees } = REAL;
  const cases = [
    ['FMA7264', 'cardiovascular'], // papillary muscle
    ['FMA49144', 'sense-organs'], // check ligament
    ['FMA58839', 'sense-organs'], // suspensory ligament of lens
    ['FMA55230', 'respiratory'], // thyro-epiglottic ligament
    ['FMA15042', 'digestive'], // taenia coli
  ];
  for (const [id, system] of cases)
    assert.equal(classifySystem(id, names, trees), system, names.get(id));
  assert.match(explainSystem('FMA7264', names, trees).rule, /part of left side of heart/);
});

test('classifySystem: tissue type and name fallback keep the good existing results', () => {
  const { names, trees } = REAL;
  const cases = [
    ['FMA70456', 'cardiovascular'], // artery trunk inside the liver
    ['FMA38507', 'muscular'], // muscle named after a bone
    ['FMA46577', 'muscular'], // intrinsic laryngeal muscle
    ['FMA40120', 'muscular'], // "retinaculum" is not "retina"
    ['FMA52734', 'skeletal'], // skull bone
    ['FMA52748', 'skeletal'], // bone by name only
    ['FMA1', null],
  ];
  for (const [id, system] of cases)
    assert.equal(classifySystem(id, names, trees), system, names.get(id));
});

test('CLASS_ROOTS decide where neither tissue, organ membership nor a name rule does', () => {
  const { names, trees } = world([
    ['FMA55131', 'ligament of larynx'],
    ['FMA99001', 'unnamed band', ['FMA55131']],
  ]);
  assert.deepEqual(explainSystem('FMA99001', names, trees), {
    system: 'respiratory',
    rule: 'is a ligament of larynx (FMA:55131)',
  });
});

test('checkCuratedRoots catches a root ID that names another concept', () => {
  assert.deepEqual(checkCuratedRoots(new Map([['FMA7088', 'heart']])), []);
  assert.match(checkCuratedRoots(new Map([['FMA7088', 'liver']]))[0], /FMA7088 should be "heart"/);
});

// ---------------------------------------------------------------------------------------
// Regions

test('classifyRegion places structures by height, side, names and ancestors', () => {
  const at = (x, y, z, size = 0.05) => ({
    min: [x - size, y - size, z - size],
    max: [x + size, y + size, z + size],
    center: [x, y, z],
  });
  const H = 1.73;
  const cases = [
    [at(0, 1.54, 0.03), 'skeletal', 'mandible', [], 'head-neck'],
    [at(0.09, 0.68, 0), 'skeletal', 'left femur', [], 'lower-limb'],
    [at(0.19, 1.26, 0), 'skeletal', 'left humerus', [], 'upper-limb'],
    [at(0.27, 0.74, 0.08), 'skeletal', 'phalanx', [], 'upper-limb'],
    [at(0, 1.29, -0.07), 'skeletal', 'seventh thoracic vertebra', [], 'back'],
    [at(0.05, 1.13, -0.05), 'skeletal', 'left twelfth rib', [], 'thorax'],
    [at(0.04, 1.18, 0.04), 'digestive', 'stomach', [], 'abdomen'],
    [at(0.02, 0.78, 0.05), 'reproductive', 'left testis', [], 'pelvis'],
    [at(0, 0.89, 0), 'urinary', 'urinary bladder', [], 'pelvis'],
    // finding 8, positions measured on BodyParts3D
    [at(0, 1.55, -0.036), 'skeletal', 'atlas', [], 'back'],
    [at(0, 1.534, -0.04), 'skeletal', 'axis', [], 'back'],
    [at(0, 1.555, -0.042), 'nervous', 'central canal of spinal cord', [], 'back'],
    [at(0, 0.842, -0.073), 'muscular', 'external anal sphincter', ['perineal muscle'], 'pelvis'],
    [at(0.025, 0.886, -0.078), 'muscular', 'right coccygeus', ['muscle of pelvis'], 'pelvis'],
    [at(0.025, 0.886, -0.078), 'muscular', 'unnamed pelvic floor muscle', [], 'pelvis'], // below the back
    [
      at(0.047, 1.408, -0.057),
      'muscular',
      'right iliocostalis cervicis',
      ['postvertebral muscle'],
      'back',
    ],
    [
      at(0.126, 1.403, -0.048),
      'muscular',
      'right supraspinatus',
      ['intrinsic muscle of shoulder'],
      'upper-limb',
    ],
    [
      at(0.13, 1.317, -0.062),
      'muscular',
      'right teres major',
      ['intrinsic muscle of shoulder'],
      'upper-limb',
    ],
    // name rules still match word starts
    // "vertebra" no longer matches "vertebral": the arteries go by position
    [at(0.03, 1.5, -0.03), 'cardiovascular', 'right vertebral artery', [], 'head-neck'],
    [at(0.05, 1.4, -0.05), 'cardiovascular', 'right dorsal scapular artery', [], 'upper-limb'],
    [at(0.05, 1.3, -0.05), 'cardiovascular', 'right subscapular artery', [], 'upper-limb'],
    [at(0.05, 1.42, -0.03), 'cardiovascular', 'left suprascapular vein', [], 'upper-limb'],
    // every deltoid part is upper limb; superficial and intermediate back muscles are back
    [
      at(0.12, 1.4, 0.01),
      'muscular',
      'clavicular part of right deltoid',
      ['zone of deltoid'],
      'upper-limb',
    ],
    [at(0.05, 1.47, -0.05), 'muscular', 'right levator scapulae', [], 'back'],
    [at(0.05, 1.4, -0.06), 'muscular', 'right serratus posterior superior', [], 'back'],
    [at(0.03, 1.5, -0.05), 'muscular', 'descending part of right trapezius', [], 'back'],
  ];
  for (const [bounds, system, name, ancestors, region] of cases) {
    assert.equal(classifyRegion(bounds, H, system, name, ancestors), region, name);
  }
  assert.equal(
    classifyRegion({ min: [0, 0, 0], max: [0, 1.7, 0], center: [0, 0.85, 0] }, H, 'integumentary'),
    'whole-body',
  );
  assert.deepEqual(explainRegion(at(0, 1.55, -0.036), H, 'skeletal', 'atlas'), {
    region: 'back',
    rule: 'name contains "atlas"',
  });
});

// ---------------------------------------------------------------------------------------
// Overrides and content

test('parseOverrides accepts exclude/alias decisions and rejects incomplete ones', () => {
  const parsed = parseOverrides({
    structures: {
      'FMA:1': { exclude: true, reason: 'expert must confirm' },
      'FMA:2': { aliasOf: 'FMA:3', reason: 'synonym' },
    },
    elements: { FJ9M: { concept: 'FMA:3', reason: 'moved' } },
    allowedOverlaps: [{ ids: ['FMA:5', 'FMA:4'], reason: 'on purpose' }],
  });
  assert.equal(parsed.structures.size, 2);
  assert.deepEqual(parsed.allowedOverlaps[0].ids, ['FMA:4', 'FMA:5']);
  const bad = (json, pattern) => assert.throws(() => parseOverrides(json), pattern);
  bad({ structures: { 'FMA:1': { exclude: true } } }, /needs a reason/);
  bad({ structures: { 'FMA:1': { exclude: true, aliasOf: 'FMA:2', reason: 'x' } } }, /not both/);
  bad({ structures: { 'FMA:1': { reason: 'x' } } }, /needs "exclude"/);
  bad({ structures: { 'FMA:1': { exclude: true, en: 'X', reason: 'x' } } }, /cannot also have en/);
  bad({ structures: { 'FMA:1': { system: 'bones', reason: 'x' } } }, /system must be one of/);
  bad({ structures: { 'FMA:1': { region: 'arm', reason: 'x' } } }, /region must be one of/);
  bad({ allowedOverlaps: [{ ids: ['FMA:1', 'FJ2'], reason: 'x' }] }, /two FMA/);
  const edits = parseOverrides({
    structures: {
      'FMA:7': {
        en: 'Coeliac trunk',
        system: 'cardiovascular',
        region: 'abdomen',
        reason: 'expert',
      },
      'FMA:8': { dropReviewedContent: true, reason: 'moved to FMA:7' },
    },
    allowedOverlaps: [{ ids: ['FJ2', 'FJ1'], reason: 'on purpose' }],
  });
  assert.equal(edits.structures.get('FMA:7').en, 'Coeliac trunk');
  assert.deepEqual(edits.allowedOverlaps[0].ids, ['FJ1', 'FJ2']);
  bad({ structures: { FMA1: { exclude: true, reason: 'x' } } }, /not an FMA/);
  bad({ structures: { 'FMA:1': { exclude: true, reason: 'x', note: 1 } } }, /unknown "note"/);
  bad({ elements: { FJ1: { reason: 'x' } } }, /exactly one/);
  bad({ extra: {} }, /unknown key "extra"/);
});

const approved = { status: 'approved', reviewer: 'Dr A', date: '2026-12-01' };
const entry = (id, en, system, region, extra = {}) => ({
  id,
  names: { en },
  system,
  region,
  sources: [SOURCE],
  review: { status: 'draft' },
  ...extra,
});

test('mergeContent keeps reviewed text, extra sources and human edits; resets approval on changes', () => {
  const extraSource = { title: 'Gray’s Anatomy, 42nd ed.', page: '123' };
  const previous = {
    structures: [
      // The reviewer's cases: an expert renamed and approved; an expert fixed a region.
      entry('FMA:50737', 'Coeliac trunk', 'cardiovascular', 'abdomen', {
        names: { en: 'Coeliac trunk', la: 'Truncus coeliacus' },
        description: 'Reviewed text.',
        sources: [SOURCE, extraSource],
        review: approved,
      }),
      entry('FMA:3958', 'Right vertebral artery', 'cardiovascular', 'head-neck', {
        review: approved,
      }),
      // Rule changes on approved entries: taken, and the entry goes back to draft.
      entry('FMA:7264', 'Papillary muscle', 'muscular', 'thorax', { review: approved }),
      entry('FMA:12519', 'Atlas', 'skeletal', 'head-neck', { review: approved }),
      entry('FMA:14812', 'Celiac trunk', 'cardiovascular', 'abdomen', {
        names: { en: 'Celiac trunk', la: 'Truncus coeliacus' },
      }),
    ],
  };
  const lastGenerated = {
    'FMA:50737': { en: 'Celiac artery', system: 'cardiovascular', region: 'abdomen' },
    'FMA:3958': { en: 'Right vertebral artery', system: 'cardiovascular', region: 'back' },
    'FMA:7264': { en: 'Papillary muscle', system: 'muscular', region: 'thorax' },
    'FMA:12519': { en: 'Atlas', system: 'skeletal', region: 'head-neck' },
  };
  const { content, changes } = mergeContent(
    previous,
    [
      entry('FMA:50737', 'Celiac artery', 'cardiovascular', 'abdomen'),
      entry('FMA:3958', 'Right vertebral artery', 'cardiovascular', 'back'),
      entry('FMA:7264', 'Papillary muscle', 'cardiovascular', 'thorax'),
      entry('FMA:12519', 'Atlas', 'skeletal', 'back'),
      entry('FMA:4', 'New', 'skeletal', 'back'),
    ],
    { lastGenerated },
  );
  const [coeliac, vertebral, papillary, atlas, added] = content.structures;
  assert.deepEqual(coeliac, previous.structures[0], 'human rename kept, still approved');
  assert.deepEqual(vertebral, previous.structures[1], 'human region fix kept, still approved');
  assert.equal(papillary.system, 'cardiovascular');
  assert.deepEqual(papillary.review, { status: 'draft' });
  assert.equal(atlas.region, 'back');
  assert.deepEqual(atlas.review, { status: 'draft' }, 'a region change resets approval too');
  assert.equal(added.review.status, 'draft');
  assert.deepEqual(
    changes.keptEdits.map((c) => [c.id, c.field, c.kept]),
    [
      ['FMA:50737', 'English name', 'Coeliac trunk'],
      ['FMA:3958', 'region', 'head-neck'],
    ],
  );
  assert.deepEqual(
    changes.resetToDraft.map((c) => [c.id, c.changed]),
    [
      ['FMA:7264', 'system'],
      ['FMA:12519', 'region'],
    ],
  );
  assert.deepEqual(changes.removed, [{ id: 'FMA:14812', name: 'Celiac trunk', reviewed: true }]);
  assert.deepEqual(changes.added, [{ id: 'FMA:4', name: 'New' }]);
  const text = formatContentChanges(changes, {
    regionRules: new Map([['FMA:12519', 'name contains "atlas"']]),
    removedWhy: new Map([['FMA:14812', 'alias of FMA:50737']]),
  });
  assert.match(text, /FMA:12519 Atlas: head-neck → \*\*back\*\* \(name contains "atlas"\)/);
  assert.match(text, /FMA:14812 Celiac trunk \(reviewed\): alias of FMA:50737/);
  assert.match(text, /FMA:50737 English name: kept "Coeliac trunk"/);
});

test('mergeContent: overrides win; without a last-import record approved values are kept', () => {
  const previous = {
    structures: [entry('FMA:1', 'Femur', 'skeletal', 'lower-limb', { review: approved })],
  };
  const fresh = [entry('FMA:1', 'Femur', 'skeletal', 'pelvis')];
  const conservative = mergeContent(previous, fresh);
  assert.equal(conservative.content.structures[0].region, 'lower-limb');
  assert.equal(conservative.content.structures[0].review.status, 'approved');
  assert.equal(conservative.changes.conflicts.length, 1);

  const overridden = mergeContent(previous, fresh, {
    overridden: new Map([['FMA:1', ['region']]]),
  });
  assert.equal(overridden.content.structures[0].region, 'pelvis');
  assert.equal(overridden.content.structures[0].review.status, 'draft');
  assert.equal(mergeContent(null, fresh).changes.added.length, 1);
});

test('formatDecidedBy lists the rule behind every system and region', () => {
  const text = formatDecidedBy([
    {
      id: 'FMA:1',
      name: 'Atlas',
      system: 'skeletal',
      systemRule: 'part of skeletal system',
      region: 'back',
      regionRule: 'name contains "atlas"',
    },
  ]);
  assert.match(
    text,
    /- FMA:1 Atlas: \*\*skeletal\*\* \(part of skeletal system\); \*\*back\*\* \(name contains "atlas"\)/,
  );
});

// ---------------------------------------------------------------------------------------
// The whole import on a tiny fake download

const TEXT = {
  'isa_parts_list_e.txt': 'concept id\trepresentation id\ten\nFMA9623\tBP1\tperineal muscle\n',
  'partof_parts_list_e.txt': 'concept id\trepresentation id\ten\n',
  'isa_inclusion_relation_list.txt': 'parent id\tparent name\tchild id\tchild name\n',
  'partof_inclusion_relation_list.txt': 'parent id\tparent name\tchild id\tchild name\n',
  'isa_element_parts.txt':
    'concept id\tname\telement file id\nFMA9623\tperineal muscle\tFJ6\nFMA9623\tperineal muscle\tFJ6M\n',
  'partof_element_parts.txt': 'concept id\tname\telement file id\n',
};

async function fakeDownload(dir, objs, text = TEXT) {
  for (const [file, content] of Object.entries(text)) await writeFile(join(dir, file), content);
  const entries = Object.fromEntries(
    Object.entries(objs).map(([id, obj]) => [`isa_BP3D_4.0_obj_99/${id}.obj`, strToU8(obj)]),
  );
  await writeFile(join(dir, 'isa_BP3D_4.0_obj_99.zip'), zipSync(entries));
  // A PART-OF archive with a conflicting copy: it must be ignored when the IS-A one is there.
  await writeFile(
    join(dir, 'partof_BP3D_4.0_obj_99.zip'),
    zipSync({ 'p/FJ1.obj': strToU8(box('FMA7088', 'heart', [0, 0, 0])) }),
  );
}

const OBJS = {
  FJ1: box('FMA24474', 'left femur', [90, 0, 450]),
  FJ2: box('FMA24475', 'right femur', [-90, 0, 450]),
  FJ3: box('FMA7485', 'sternum', [0, -90, 1300]),
  FJ4: box('FMA9165', 'seventh thoracic vertebra', [0, 60, 1250]),
  FJ5: box('FMA9165', 'seventh thoracic vertebra', [0, 60, 1250]), // exact duplicate
  FJ6: box(null, null, [-10, 0, 800], 5), // no concept: takes FJ6M's
  FJ6M: box('FMA21930', 'external anal sphincter', [10, 0, 800], 5),
  FJ7: box('FMA15746', 'Hepatovenous segment VIII', [-60, -100, 1100], 30),
  FJ8: box('FMA15747', 'Hepatovenous segment IX', [-60, -100, 1100], 30, [1.02, 1, 1]), // shared
};

async function withDirs(fn) {
  const root = await mkdtemp(join(tmpdir(), 'bp3d-'));
  const raw = join(root, 'raw');
  const out = join(root, 'out');
  await mkdir(raw);
  await mkdir(out);
  try {
    await fn({ root, raw, out, glbDir: join(out, 'glb'), contentFile: join(root, 'content.json') });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function writeOverrides(root, structures) {
  const file = join(root, 'overrides.json');
  await writeFile(file, JSON.stringify({ structures }));
  return file;
}

test('importBodyParts3D converts a small download into chunk inputs, content and a report', async () => {
  await withDirs(async ({ root, raw, out, glbDir, contentFile }) => {
    await fakeDownload(raw, OBJS);
    // Reviewed work that must survive the import.
    await writeFile(
      contentFile,
      JSON.stringify({
        structures: [
          {
            id: 'FMA:24474',
            names: { en: 'Left femur', la: 'Femur sinistrum' },
            system: 'skeletal',
            region: 'lower-limb',
            sources: [SOURCE],
            review: { status: 'draft' },
          },
        ],
      }),
    );
    const sums = EXPECTED_TEXT_FILES.concat([
      'isa_BP3D_4.0_obj_99.zip',
      'partof_BP3D_4.0_obj_99.zip',
    ]).map(
      async (f) =>
        `${createHash('sha256')
          .update(await readFile(join(raw, f)))
          .digest('hex')}  ${f}`,
    );
    const checksumFile = join(root, 'sums');
    await writeFile(checksumFile, `${(await Promise.all(sums)).join('\n')}\n`);
    const reportFile = join(root, 'reports', 'dups.md');
    const overridesFile = await writeOverrides(root, {
      'FMA:15747': {
        exclude: true,
        reason: 'Shares its mesh with segment VIII; expert must confirm.',
      },
    });

    const result = await importBodyParts3D({
      rawDir: raw,
      glbDir,
      outRoot: out,
      contentFile,
      overridesFile,
      checksumFile,
      reportFile,
      log: () => {},
    });
    assert.equal(result.structures, 6); // 2 femurs, sternum, vertebra, sphincter, segment VIII

    const files = (await readdir(glbDir)).sort();
    assert.ok(files.includes('skeletal__lower-limb.glb'), files.join(', '));

    // Left femur ends up at +X, Y-up (feet at 0), and keeps its exact ID in extras.
    const io = await createIO();
    const nodes = async (file) => (await io.read(join(glbDir, file))).getRoot().listNodes();
    const left = (await nodes('skeletal__lower-limb.glb')).find(
      (n) => n.getExtras().structureId === 'FMA:24474',
    );
    const position = left.getMesh().listPrimitives()[0].getAttribute('POSITION');
    assert.ok(position.getMin([])[0] > 0, 'left side should be at +X');
    assert.ok(position.getMin([])[1] >= 0, 'feet at y = 0');

    // The duplicate vertebra mesh was dropped: 12 triangles, not 24.
    const vertebra = (await nodes('skeletal__back.glb')).find(
      (n) => n.getExtras().structureId === 'FMA:9165',
    );
    assert.equal(vertebra.getMesh().listPrimitives()[0].getIndices().getCount(), 36);

    const content = JSON.parse(await readFile(contentFile, 'utf8'));
    const byId = new Map(content.structures.map((s) => [s.id, s]));
    assert.deepEqual(byId.get('FMA:24474').names, { en: 'Left femur', la: 'Femur sinistrum' });
    assert.equal(byId.get('FMA:24474').review.status, 'draft');
    assert.equal(byId.get('FMA:21930').names.en, 'External anal sphincter'); // not "Perineal muscle"
    assert.equal(byId.get('FMA:15746').names.en, 'Hepatovenous segment VIII'); // header casing
    assert.ok(!byId.has('FMA:15747'), 'excluded by the overrides file');
    assert.ok(!byId.has('FMA:9623'));
    assert.ok(!byId.has('FMA:7088'), 'the PART-OF archive is not read when the IS-A one is there');

    const report = await readFile(reportFile, 'utf8');
    assert.match(report, /\| FJ4 +\| FJ5 +\| exact +\| 100% +\|/);
    assert.match(report, /\| FJ6 +\| External anal sphincter \(FMA:21930\) +\| mirror FJ6M +\|/);
    assert.match(report, /removed Hepatovenous segment IX \(FMA:15747\)/);
    assert.match(
      SOURCE_CREDIT,
      /^BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4\.0 International/,
    );
  });
});

test('importBodyParts3D stops when two structures share a mesh and nothing decides it', async () => {
  await withDirs(async ({ raw, out, glbDir, contentFile }) => {
    await fakeDownload(raw, OBJS);
    await assert.rejects(
      importBodyParts3D({ rawDir: raw, glbDir, outRoot: out, contentFile, log: () => {} }),
      /FJ7 Hepatovenous segment VIII \(FMA:15746\) and FJ8 Hepatovenous segment IX \(FMA:15747\) share/,
    );
  });
});

test('importBodyParts3D fails fast on missing files, stale overrides, unclassified structures and unsafe output folders', async () => {
  await withDirs(async ({ root, raw, out, glbDir, contentFile }) => {
    const { FJ7, FJ8, ...objs } = OBJS;
    void FJ7;
    void FJ8;
    const run = (extra = {}) =>
      importBodyParts3D({
        rawDir: raw,
        glbDir,
        outRoot: out,
        contentFile,
        log: () => {},
        ...extra,
      });

    const { 'partof_element_parts.txt': _missing, ...partial } = TEXT;
    void _missing;
    await fakeDownload(raw, objs, partial);
    await assert.rejects(run(), /Missing BodyParts3D text files[\s\S]*partof_element_parts\.txt/);

    await fakeDownload(raw, objs);
    const stale = await writeOverrides(root, { 'FMA:999': { exclude: true, reason: 'old' } });
    await assert.rejects(
      run({ overridesFile: stale }),
      /FMA:999 is not a structure in this download/,
    );

    await fakeDownload(raw, { ...objs, FJ9: box('FMA77777', 'mystery thing', [0, 0, 900]) });
    await assert.rejects(run(), /1 structures have no body system[\s\S]*FMA:77777 mystery thing/);

    await writeFile(join(root, 'keep.txt'), 'must survive');
    await assert.rejects(run({ glbDir: root }), /Refusing to delete/);
    assert.equal(await readFile(join(root, 'keep.txt'), 'utf8'), 'must survive');
  });
});

async function checksums(root, raw) {
  const files = (await readdir(raw)).sort();
  const lines = await Promise.all(
    files.map(
      async (f) =>
        `${createHash('sha256')
          .update(await readFile(join(raw, f)))
          .digest('hex')}  ${f}`,
    ),
  );
  const file = join(root, 'sums');
  await writeFile(file, `${lines.join('\n')}\n`);
  return file;
}

const SEGMENT_IX = {
  'FMA:15747': { exclude: true, reason: 'Shares its mesh with segment VIII; expert must confirm.' },
};

test('only files listed in the checksum file are read; anything else stops the import', async () => {
  await withDirs(async ({ root, raw, out, glbDir, contentFile }) => {
    await fakeDownload(raw, OBJS);
    // The IS-A archive is a symlink to a file elsewhere: stat follows it.
    await rename(join(raw, 'isa_BP3D_4.0_obj_99.zip'), join(root, 'real.zip'));
    await symlink(join(root, 'real.zip'), join(raw, 'isa_BP3D_4.0_obj_99.zip'));
    const checksumFile = await checksums(root, raw);
    const overridesFile = await writeOverrides(root, SEGMENT_IX);
    const run = () =>
      importBodyParts3D({
        rawDir: raw,
        glbDir,
        outRoot: out,
        contentFile,
        overridesFile,
        checksumFile,
        log: () => {},
      });
    assert.equal((await run()).structures, 6);

    await writeFile(
      join(raw, 'isa_BP3D_4.1_obj_99.zip'),
      zipSync({ 'x/FJ99.obj': strToU8(box('FMA7198', 'pancreas', [0, 0, 0])) }),
    );
    await mkdir(join(raw, 'extracted'));
    await assert.rejects(run(), (error) => {
      assert.match(
        error.message,
        /isa_BP3D_4\.1_obj_99\.zip is in .* but not in the checksum file/,
      );
      assert.match(error.message, /extracted is in .* but not in the checksum file/);
      return true;
    });
    await assert.rejects(
      checkRawFolder(raw, new Map([['isa_BP3D_4.0_obj_99.zip', 'x']])),
      /isa_parts_list_e\.txt is not listed/,
    );
  });
});

test('overrides correct name, system and region; human edits survive; reviewed content is never dropped silently', async () => {
  await withDirs(async ({ root, raw, out, glbDir, contentFile }) => {
    await fakeDownload(raw, OBJS);
    const lastImportFile = join(root, 'last.json');
    const run = (structures) =>
      writeOverrides(root, { ...SEGMENT_IX, ...structures }).then((overridesFile) =>
        importBodyParts3D({
          rawDir: raw,
          glbDir,
          outRoot: out,
          contentFile,
          overridesFile,
          lastImportFile,
          log: () => {},
        }),
      );
    await run({
      'FMA:7485': { en: 'Sternum (corrected)', system: 'muscular', region: 'back', reason: 'test' },
    });
    let content = JSON.parse(await readFile(contentFile, 'utf8'));
    const sternum = content.structures.find((s) => s.id === 'FMA:7485');
    assert.deepEqual(
      [sternum.names.en, sternum.system, sternum.region],
      ['Sternum (corrected)', 'muscular', 'back'],
    );
    assert.ok(
      (await readdir(glbDir)).includes('muscular__back.glb'),
      'the override decides the chunk',
    );

    // A person renames the femur, moves the vertebra and approves both in the content file.
    for (const s of content.structures) {
      if (s.id === 'FMA:24474') s.names = { en: 'Thigh bone', la: 'Femur' };
      if (s.id === 'FMA:9165') s.region = 'thorax';
      if (['FMA:24474', 'FMA:9165', 'FMA:21930'].includes(s.id)) {
        s.review = { status: 'approved', reviewer: 'Dr A', date: '2026-12-08' };
      }
    }
    await writeFile(contentFile, JSON.stringify(content));
    const second = await run({});
    content = JSON.parse(await readFile(contentFile, 'utf8'));
    const byId = new Map(content.structures.map((s) => [s.id, s]));
    assert.equal(byId.get('FMA:24474').names.en, 'Thigh bone');
    assert.equal(byId.get('FMA:24474').review.status, 'approved');
    assert.equal(byId.get('FMA:9165').region, 'thorax');
    assert.ok(
      (await readdir(glbDir)).includes('skeletal__thorax.glb'),
      'the kept region decides the chunk',
    );
    assert.equal(
      byId.get('FMA:7485').system,
      'skeletal',
      'without the override the importer value returns',
    );
    assert.equal(second.contentChanges.keptEdits.length, 2);

    // Excluding the approved sphincter would drop reviewed content: the import stops...
    const drop = { 'FMA:21930': { exclude: true, reason: 'test' } };
    await assert.rejects(run(drop), /would drop reviewed content[\s\S]*FMA:21930/);
    // ...unless the overrides file accepts it.
    await run({ 'FMA:21930': { ...drop['FMA:21930'], dropReviewedContent: true } });
    assert.ok(
      !JSON.parse(await readFile(contentFile, 'utf8')).structures.some((s) => s.id === 'FMA:21930'),
    );

    // An alias must point at a structure that stays.
    await assert.rejects(
      run({ 'FMA:15746': { aliasOf: 'FMA:15747', reason: 'test' } }),
      /FMA:15746: aliasOf FMA:15747 must be a structure that stays/,
    );
  });
});

test('findOverlaps: containment thresholds for vessels (90%) and copies (85%)', () => {
  const big = (id, concept) => element(id, concept, [0, 0, 0], 40);
  const poking = (id, concept, x) => element(id, concept, [x, 0, 0], 8);
  const isVessel = (c) => c !== 'FMA9';
  // 15/16 of the small box inside: flagged for vessels and for copies.
  const deep = findOverlaps([big('FJ1', 'FMA1'), poking('FJ2', 'FMA2', 33)], isVessel).inside;
  assert.equal(deep.length, 1);
  assert.ok(deep[0].inside > 0.9 && deep[0].inside < 0.97, `${deep[0].inside}`);
  assert.equal(findOverlaps([big('FJ1', 'FMA9'), poking('FJ2', 'FMA9', 33)]).inside.length, 1);
  // 13/16 inside: neither.
  assert.equal(
    findOverlaps([big('FJ1', 'FMA1'), poking('FJ2', 'FMA2', 35)], isVessel).inside.length,
    0,
  );
  assert.equal(findOverlaps([big('FJ1', 'FMA9'), poking('FJ2', 'FMA9', 35)]).inside.length, 0);
});

test('importBodyParts3D stops on a partial copy inside a structure until an element override decides', async () => {
  await withDirs(async ({ root, raw, out, glbDir, contentFile }) => {
    const objs = {
      ...OBJS,
      FJ10: box('FMA7205', 'left kidney', [60, 0, 1000], 30),
      FJ11: box('FMA7205', 'left kidney', [65, 5, 1005], 10),
    };
    await fakeDownload(raw, objs);
    const run = (elements) =>
      writeFile(join(root, 'o.json'), JSON.stringify({ structures: SEGMENT_IX, elements })).then(
        () =>
          importBodyParts3D({
            rawDir: raw,
            glbDir,
            outRoot: out,
            contentFile,
            overridesFile: join(root, 'o.json'),
            log: () => {},
          }),
      );
    await assert.rejects(
      run({}),
      /FJ11 left kidney \(FMA:7205\) lies 100% inside FJ10 left kidney/i,
    );
    const reportFile = join(root, 'r.md');
    await writeFile(
      join(root, 'o.json'),
      JSON.stringify({
        structures: SEGMENT_IX,
        elements: { FJ11: { exclude: true, reason: 'copy' } },
      }),
    );
    await importBodyParts3D({
      rawDir: raw,
      glbDir,
      outRoot: out,
      contentFile,
      overridesFile: join(root, 'o.json'),
      reportFile,
      log: () => {},
    });
    assert.match(
      await readFile(reportFile, 'utf8'),
      /removed file FJ11 of Left kidney \(FMA:7205\)/,
    );
  });
});

test('readElementObjs reads only the archives the checksum file lists', async () => {
  await withDirs(async ({ raw }) => {
    await writeFile(join(raw, 'a.zip'), zipSync({ 'x/FJ1.obj': strToU8('v 0 0 0') }));
    await writeFile(join(raw, 'b.zip'), zipSync({ 'x/FJ2.obj': strToU8('v 0 0 0') }));
    const all = await readElementObjs(raw);
    assert.deepEqual([...all.keys()], ['FJ1', 'FJ2']);
    const listed = await readElementObjs(raw, undefined, new Map([['a.zip', 'sum']]));
    assert.deepEqual([...listed.keys()], ['FJ1']);
  });
});
