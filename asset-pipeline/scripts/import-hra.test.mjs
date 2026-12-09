import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Document } from '@gltf-transform/core';
import { createIO } from './build-chunks.mjs';
import { publish, runHraFemale } from './hra-female.mjs';
import { formatHraReport, table } from './hra-report.mjs';
import {
  HRA_FEMALE,
  SOURCE,
  assignIds,
  brainOrientation,
  byStructureId,
  checkBrain,
  labelDisagrees,
  oneSidedIds,
  withoutSide,
  nodeDisplayName,
  partStem,
  setScopedId,
  bakeTransform,
  checkAxes,
  checkMetadata,
  crosswalkConflicts,
  displayName,
  explainHraSystem,
  findPatchesOnSurfaces,
  frameShift,
  importHraFemale,
  organKey,
  parseCsv,
  parseHraOverrides,
  pointTriangleDistance,
  readAsctbCrosswalk,
  readCrosswalk,
  readVerified,
  safeRelativePath,
  shareOnSurface,
  sideConflicts,
  sideOfName,
  simplifyDetail,
  structureIdOf,
  triangleCells,
} from './import-hra.mjs';

// ---------------------------------------------------------------------------------------
// Helpers

/** A closed axis-aligned box: centre, half-size (metres). */
function box([cx, cy, cz], [hx, hy, hz] = [0.01, 0.01, 0.01]) {
  const positions = [];
  for (const dz of [-hz, hz])
    for (const dy of [-hy, hy])
      for (const dx of [-hx, hx]) positions.push(cx + dx, cy + dy, cz + dz);
  // prettier-ignore
  const indices = [0,2,1, 1,2,3, 4,5,6, 5,7,6, 0,1,4, 1,5,4, 2,6,3, 3,6,7, 0,4,2, 2,4,6, 1,3,5, 3,7,5];
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}

/** A flat square grid in the XY plane (an open surface), n x n cells. */
function grid(n, size = 0.1, z = 0) {
  const positions = [];
  const indices = [];
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) positions.push((i / n) * size, (j / n) * size, z);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      indices.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1);
    }
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * A tiny HRA-like body: skin (with a node transform that must be baked), corneas, patellae,
 * two menisci sharing one FMA ID, a vertebra with only a UBERON ID, a brain part with no ID.
 */
async function makeGlb() {
  const document = new Document();
  const buffer = document.createBuffer();
  const scene = document.createScene();
  const mesh = (name, { positions, indices }) =>
    document
      .createMesh(name)
      .addPrimitive(
        document
          .createPrimitive()
          .setAttribute(
            'POSITION',
            document.createAccessor().setType('VEC3').setArray(positions).setBuffer(buffer),
          )
          .setIndices(
            document.createAccessor().setType('SCALAR').setArray(indices).setBuffer(buffer),
          ),
      );
  const root = document.createNode('VH_F');
  scene.addChild(root);
  const group = (name) => {
    const node = document.createNode(name);
    root.addChild(node);
    return node;
  };
  const integument = group('VH_F_integumentary_system');
  const nervous = group('VH_F_nervous_system');
  const skeletal = group('VH_F_skeletal_system');
  const limb = group('VH_F_lower_limb');
  // Skin: modelled at the origin, placed by its node: x -0.4..0.4, y -0.8..0.9, z -0.2..0.1.
  integument.addChild(
    document
      .createNode('VH_F_skin')
      .setMesh(mesh('skin', box([0, 0, 0], [0.4, 0.85, 0.15])))
      .setTranslation([0, 0.05, -0.05]),
  );
  const add = (parent, name, centre, half) =>
    parent.addChild(document.createNode(name).setMesh(mesh(name, box(centre, half))));
  add(nervous, 'VH_F_cornea_L', [0.03, 0.75, 0.08]);
  add(nervous, 'VH_F_cornea_R', [-0.03, 0.75, 0.08]);
  add(nervous, 'Allen_thalamus_L', [0.01, 0.8, 0]);
  add(skeletal, 'VH_F_thoracic_vertebra_1', [0, 0.5, -0.12]);
  add(limb, 'VH_F_patella_L', [0.1, -0.4, 0.02]);
  add(limb, 'VH_F_patella_R', [-0.1, -0.4, 0.02]);
  add(limb, 'VH_F_meniscus_L', [0.1, -0.42, -0.02]);
  add(limb, 'VH_F_meniscus_R', [-0.1, -0.42, -0.02]);
  return (await createIO()).writeBinary(document);
}

const CROSSWALK = [
  'node_name,OntologyID,label',
  'VH_F_skin,UBERON:0002097,skin of body',
  'VH_F_cornea_L,FMA:58240,Left cornea',
  'VH_F_cornea_R,FMA:058239,Right cornea',
  'VH_F_thoracic_vertebra_1,UBERON:0004626,thoracic vertebra 1',
  'VH_F_patella_L,FMA:24487,Left patella',
  'VH_F_patella_R,FMA:24486,Right patella',
  'VH_F_meniscus_L,FMA:64019,Articular disk of knee joint',
  'VH_F_meniscus_R,FMA:64019,Articular disk of knee joint',
  '',
].join('\n');

const ASCTB = [
  '"Title, with a comma",,,,,,,',
  'Version Number:,v1.10,,,,,,',
  'anatomical_structure_of,source_spatial_entity,node_name,label,OntologyID,representation_of,node_type,glb file of single organs',
  '#VHFSkinV1.2,#VHFemaleOrgans,VH_F_skin,skin of body,UBERON:0002097,x,mesh,VH_F_Skin',
  '#VHFLeftEye,#VHFemaleOrgans,VH_F_cornea_L,Left cornea,FMA:58240,x,mesh,eye',
  '#VHFRightEye,#VHFemaleOrgans,VH_F_cornea_R,Right cornea,FMA:058239,x,mesh,eye',
  '#VHFAllenBrain,#VHFemaleOrgans,Allen_thalamus_L,-,-,-,mesh,brain',
  '#VHFVertebrae,#VHFemaleOrgans,VH_F_thoracic_vertebra_1,thoracic vertebra 1,UBERON:0004626,x,mesh,v',
  '#VHFLeftKnee,#VHFemaleOrgans,VH_F_patella_L,Left patella,FMA:24487,x,mesh,knee',
  '#VHFRightKnee,#VHFemaleOrgans,VH_F_patella_R,Right patella,FMA:24486,x,mesh,knee',
  '#VHFLeftKnee,#VHFemaleOrgans,VH_F_meniscus_L,meniscus,FMA:64019,x,mesh,knee',
  '#VHFRightKnee,#VHFemaleOrgans,VH_F_meniscus_R,meniscus,FMA:64019,x,mesh,knee',
  '',
].join('\n');

const METADATA = [
  'title: 3D Reference Organ Set for United, Female',
  'license: >-',
  '  Creative Commons Attribution 4.0 International ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/))',
  `doi: ${HRA_FEMALE.doi}`,
  '',
].join('\n');

const ASCTB_METADATA = METADATA.replace(HRA_FEMALE.doi, HRA_FEMALE.asctbDoi);

/** Writes the fake download, checksum and overrides files; returns the paths. */
async function makeDownload(
  overrides = { nodes: {}, structures: {}, allowedOverlaps: [] },
  { crosswalk = CROSSWALK, asctb = ASCTB } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), 'hra-test-'));
  const rawDir = join(dir, 'raw');
  const files = {
    [HRA_FEMALE.glb]: Buffer.from(await makeGlb()),
    [HRA_FEMALE.crosswalk]: Buffer.from(crosswalk),
    [HRA_FEMALE.metadata]: Buffer.from(METADATA),
    [HRA_FEMALE.asctbCrosswalk]: Buffer.from(asctb),
    [HRA_FEMALE.asctbMetadata]: Buffer.from(ASCTB_METADATA),
  };
  for (const [file, bytes] of Object.entries(files)) {
    await mkdir(join(rawDir, file, '..'), { recursive: true });
    await writeFile(join(rawDir, file), bytes);
  }
  const checksumFile = join(dir, 'hra-female.sha256');
  await writeFile(
    checksumFile,
    `# comment\n${Object.entries(files)
      .map(([file, bytes]) => `${sha256(bytes)}  ${file}`)
      .join('\n')}\n`,
  );
  const overridesFile = join(dir, 'overrides.json');
  await writeFile(overridesFile, JSON.stringify(overrides));
  const outRoot = join(dir, 'out');
  return {
    dir,
    rawDir,
    checksumFile,
    overridesFile,
    outRoot,
    glbDir: join(outRoot, 'hra-female-glb'),
    contentFile: join(dir, 'hra-female.json'),
    lastImportFile: join(dir, 'last-import.json'),
    log: () => {},
  };
}

// ---------------------------------------------------------------------------------------
// Download integrity

test('safeRelativePath accepts plain relative paths only', () => {
  assert.equal(safeRelativePath('united-female-v1.10/3d-vh-f-united.glb'), true);
  // POSIX rules on every platform: no drive letters or backslashes even on Windows.
  for (const bad of [
    '',
    '/etc/passwd',
    '../x',
    'a/../b',
    './a',
    'a//b',
    'a\\b',
    'a/',
    'C:/Windows/x',
    'c:x',
    'D:\\raw\\x.glb',
  ]) {
    assert.equal(safeRelativePath(bad), false, bad);
  }
});

test('readVerified returns only listed files, checked on the bytes it returns', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hra-sum-'));
  try {
    await mkdir(join(dir, 'a'));
    await writeFile(join(dir, 'a', 'x.csv'), 'hello');
    await writeFile(join(dir, 'unlisted.glb'), 'not read');
    const sums = join(dir, 'sums');
    await writeFile(sums, `${sha256('hello')}  a/x.csv\n`);
    const files = await readVerified(dir, sums, ['a/x.csv']);
    assert.deepEqual([...files.keys()], ['a/x.csv']);
    assert.equal(files.get('a/x.csv').toString(), 'hello');

    await writeFile(join(dir, 'a', 'x.csv'), 'changed');
    await assert.rejects(readVerified(dir, sums), /a\/x\.csv: expected sha256/);
    await assert.rejects(readVerified(dir, sums, ['b.glb']), /b\.glb: not listed/);
    await writeFile(sums, `${sha256('x')}  ../outside\n${sha256('x')}  a/missing.csv\n`);
    await assert.rejects(readVerified(dir, sums), (error) => {
      assert.match(error.message, /\.\.\/outside: checksum entries must be relative paths/);
      assert.match(error.message, /a\/missing\.csv: missing/);
      return true;
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('checkMetadata needs CC BY 4.0 and the expected DOI', () => {
  checkMetadata(METADATA, HRA_FEMALE.doi);
  assert.throws(
    () => checkMetadata(METADATA.replace('licenses/by/4.0', 'licenses/by-nc/4.0'), HRA_FEMALE.doi),
    /not CC BY 4\.0/,
  );
  assert.throws(() => checkMetadata(METADATA, 'https://doi.org/10.1/other'), /DOI is not/);
});

// ---------------------------------------------------------------------------------------
// Crosswalks and IDs

test('parseCsv handles quotes, doubled quotes, commas and CRLF', () => {
  assert.deepEqual(parseCsv('a,"b, c","say ""hi"""\r\nd,,e\n'), [
    ['a', 'b, c', 'say "hi"'],
    ['d', '', 'e'],
  ]);
});

test('readCrosswalk maps node names to IDs and stops on conflicting rows', () => {
  const map = readCrosswalk(CROSSWALK);
  assert.deepEqual(map.get('VH_F_patella_L'), { ontologyId: 'FMA:24487', label: 'Left patella' });
  assert.throws(() => readCrosswalk('node,id,label\n'), /unexpected header/);
  assert.throws(
    () => readCrosswalk('node_name,OntologyID,label\nX,FMA:1,a\nX,FMA:2,a\n'),
    /X has two IDs/,
  );
});

test('readAsctbCrosswalk skips the title block and reads organ, type and ID', () => {
  const map = readAsctbCrosswalk(ASCTB);
  assert.deepEqual(map.get('VH_F_cornea_L'), {
    organ: '#VHFLeftEye',
    nodeType: 'mesh',
    ontologyId: 'FMA:58240',
    label: 'Left cornea',
  });
  assert.equal(map.get('Allen_thalamus_L').ontologyId, null);
  assert.throws(() => readAsctbCrosswalk('a,b\n'), /no header row/);
});

test('crosswalkConflicts lists nodes whose two crosswalks disagree', () => {
  const a = new Map([['N', { ontologyId: 'FMA:1' }]]);
  const b = new Map([['N', { ontologyId: 'FMA:2' }]]);
  assert.deepEqual(crosswalkConflicts(a, b, ['N', 'M']), ['N: crosswalk.csv FMA:1, ASCT+B FMA:2']);
  assert.deepEqual(crosswalkConflicts(a, a, ['N']), []);
});

test('structureIdOf: FMA (normalised), then UBERON; nothing for missing IDs (ADR 0008)', () => {
  assert.deepEqual(structureIdOf('FMA:24487'), { id: 'FMA:24487', kind: 'fma', normalised: false });
  assert.deepEqual(structureIdOf('FMA:0329299'), {
    id: 'FMA:329299',
    kind: 'fma',
    normalised: true,
  });
  assert.deepEqual(structureIdOf('UBERON:0002097'), {
    id: 'UBERON:0002097',
    kind: 'uberon',
    normalised: false,
  });
  assert.deepEqual(structureIdOf(null), { id: null, kind: 'none', normalised: false });
  assert.deepEqual(structureIdOf('-'), { id: null, kind: 'none', normalised: false });
});

test('setScopedId, partStem and nodeDisplayName', () => {
  assert.equal(setScopedId('VH_F_ilium_compact_bone_L'), 'hra-female-ilium-compact-bone-l');
  assert.equal(setScopedId('Allen_head_of_caudate_R'), 'hra-female-allen-head-of-caudate-r');
  assert.equal(
    setScopedId('VH_F_left_superomedial_segment1'),
    'hra-female-left-superomedial-segment1',
  );
  assert.equal(partStem('VH_F_renal_papilla_L_a'), 'renal_papilla');
  assert.equal(partStem('VH_F_renal_papilla_R_j'), 'renal_papilla');
  assert.equal(partStem('VH_F_right_cardinal_ligament_of_uterus'), 'cardinal_ligament_of_uterus');
  assert.equal(partStem('VH_F_hilum_upper_L'), 'hilum');
  assert.equal(partStem('VH_F_fundus_of_urinary_bladder_dome'), 'fundus_of_urinary_bladder');
  assert.equal(partStem('VH_F_superior_rectal_vein'), 'superior_rectal_vein');
  assert.equal(nodeDisplayName('Allen_head_of_caudate_L'), 'Left head of caudate');
  assert.equal(nodeDisplayName('VH_F_basal_plate'), 'Basal plate');
});

test('assignIds: FMA, UBERON, set-scoped; joins only the same part; splits shared IDs', () => {
  const e = (node, ontologyId, label = '') => ({ node, ontologyId, label });
  const { ids, notes } = assignIds(
    [
      e('VH_F_kidney_capsule_L', 'UBERON:0002015', 'kidney capsule'),
      e('VH_F_kidney_capsule_R', 'UBERON:0002015', 'kidney capsule'),
      e('VH_F_ilium_compact_bone_L', 'UBERON:0001439', 'compact bone tissue'),
      e('VH_F_ilium_compact_bone_R', 'UBERON:0001439', 'compact bone tissue'),
      e('VH_F_superior_rectal_artery', 'UBERON:0035040', 'superior rectal artery'),
      e('VH_F_superior_rectal_vein', 'UBERON:0035040', 'superior rectal artery'),
      e('VH_F_patella_L', 'FMA:24487', 'Left patella'),
      e('Allen_thalamus_L', null),
      e('VH_F_skin', 'UBERON:0002097', 'skin of body'),
    ],
    { overrideIds: new Map([['VH_F_skin', { id: 'FMA:7163', reason: 'expert' }]]) },
  );
  const id = (node) => ids.get(node).id;
  assert.equal(id('VH_F_kidney_capsule_L'), 'UBERON:0002015');
  assert.equal(id('VH_F_kidney_capsule_R'), 'UBERON:0002015');
  assert.equal(id('VH_F_ilium_compact_bone_L'), 'hra-female-ilium-compact-bone-l');
  assert.equal(ids.get('VH_F_ilium_compact_bone_L').name, 'Left ilium compact bone');
  assert.equal(id('VH_F_superior_rectal_artery'), 'UBERON:0035040');
  assert.equal(id('VH_F_superior_rectal_vein'), 'hra-female-superior-rectal-vein');
  assert.equal(id('VH_F_patella_L'), 'FMA:24487');
  assert.equal(id('Allen_thalamus_L'), 'hra-female-allen-thalamus-l');
  assert.equal(ids.get('Allen_thalamus_L').name, 'Left thalamus');
  assert.equal(id('VH_F_skin'), 'FMA:7163');
  assert.deepEqual(
    notes.map((n) => [n.id, n.why, n.kept]),
    [
      ['UBERON:0001439', 'tissue ID shared by different parts', []],
      ['UBERON:0035040', 'one ID for different parts', ['VH_F_superior_rectal_artery']],
    ],
  );
  assert.deepEqual(notes[1].suggested, {
    VH_F_superior_rectal_vein: 'hra-female-superior-rectal-vein',
  });

  // A decided node leaves the group: the artery alone keeps its ID, nothing to decide.
  const decided = assignIds(
    [
      e('VH_F_superior_rectal_artery', 'UBERON:0035040', 'superior rectal artery'),
      e('VH_F_superior_rectal_vein', 'UBERON:0035040', 'superior rectal artery'),
    ],
    {
      overrideIds: new Map([
        [
          'VH_F_superior_rectal_vein',
          { id: 'hra-female-superior-rectal-vein', en: 'Superior rectal vein', reason: 'r' },
        ],
      ]),
    },
  );
  assert.deepEqual(decided.notes, []);
  assert.equal(decided.ids.get('VH_F_superior_rectal_vein').name, 'Superior rectal vein');
  assert.equal(decided.ids.get('VH_F_superior_rectal_artery').id, 'UBERON:0035040');

  // A sided label on nodes of both sides is never joined: the matching side keeps it.
  const sided = assignIds([
    e('VH_F_kidney_L', 'UBERON:0004538', 'left kidney'),
    e('VH_F_kidney_R', 'UBERON:0004538', 'left kidney'),
  ]);
  assert.deepEqual(
    sided.notes.map((n) => [n.why, n.kept]),
    [['sided label on nodes of both sides', ['VH_F_kidney_L']]],
  );
  assert.throws(
    () => assignIds([e('VH_F_a_b', null), e('VH_F_a__b', null)]),
    /would both get hra-female-a-b/,
  );
});

test('byStructureId sorts FMA, then UBERON, then set-scoped IDs', () => {
  assert.deepEqual(
    ['hra-female-b', 'UBERON:0000010', 'FMA:200', 'hra-female-a', 'FMA:3', 'UBERON:0000002'].sort(
      byStructureId,
    ),
    ['FMA:3', 'FMA:200', 'UBERON:0000002', 'UBERON:0000010', 'hra-female-a', 'hra-female-b'],
  );
});

test('oneSidedIds finds halves where only one side has an ID; decided nodes drop out', () => {
  const e = (node, ontologyId) => ({ node, ontologyId, label: '' });
  const entries = [
    e('Allen_olfactory_bulb_L', 'UBERON:0002264'),
    e('Allen_olfactory_bulb_R', null),
    e('Allen_thalamus_L', null),
    e('Allen_thalamus_R', null),
    e('VH_F_lumbar_vertebra_5', 'UBERON:0004621'),
    e('VH_F_lumbar_vertebra_6', null),
  ];
  assert.deepEqual(oneSidedIds(entries), [
    {
      stem: 'olfactory_bulb',
      withId: ['Allen_olfactory_bulb_L UBERON:0002264'],
      without: ['Allen_olfactory_bulb_R'],
    },
  ]);
  const decided = new Map([['Allen_olfactory_bulb_R', { id: 'UBERON:0002264', reason: 'r' }]]);
  assert.deepEqual(oneSidedIds(entries, decided), []);
});

test('labelDisagrees and withoutSide', () => {
  assert.equal(labelDisagrees('Superior mesenteric artery', 'VH_F_inferior_mesenteric_vein'), true);
  assert.equal(labelDisagrees('Inferior vena cava', 'VH_F_inferior_vena_cava_a'), false);
  assert.equal(labelDisagrees('Vertebral bone 1', 'VH_F_cervical_vertebra_1'), false);
  assert.equal(labelDisagrees('Left cornea', 'VH_F_cornea_L'), false);
  assert.equal(withoutSide('Left head of caudate'), 'Head of caudate');
  assert.equal(withoutSide('Right putamen'), 'Putamen');
  assert.equal(withoutSide('Thalamus'), 'Thalamus');
});

test('brainOrientation and checkBrain: mirrored sides must be recorded, a fix is detected', () => {
  const node = (name, center) => ({ name, bounds: { center } });
  const mirrored = [
    node('Allen_thalamus_L', [-0.02, 1.5, 0]),
    node('Allen_thalamus_R', [0.02, 1.5, 0]),
    node('Allen_frontal_pole_L', [-0.03, 1.55, 0.06]),
    node('Allen_occipital_pole_L', [-0.03, 1.55, -0.1]),
    node('Allen_superior_frontal_gyrus_L', [-0.02, 1.62, 0.03]),
    node('Allen_pontine_tegmentum_L', [-0.005, 1.45, -0.02]),
    node('Allen_cerebellar_vermis_L', [0.001, 1.45, -0.07]),
  ];
  const o = brainOrientation(mirrored);
  assert.deepEqual([o.sided, o.mirrored, o.facesFront, o.upright], [5, 5, true, true]);
  assert.match(checkBrain(o, null).join(), /5 of 5 sided brain regions.*unconfirmed-mirrored/);
  const decision = { sides: 'unconfirmed-mirrored', reason: 'r' };
  assert.deepEqual(checkBrain(o, decision), []);
  // A fixed release: the recorded workaround must go.
  const fixed = brainOrientation(
    mirrored.map((n) => node(n.name, [-n.bounds.center[0], ...n.bounds.center.slice(1)])),
  );
  assert.match(checkBrain(fixed, decision).join(), /the source changed/);
  assert.deepEqual(checkBrain(fixed, null), []);
  // A brain facing backwards or upside down stops the import.
  const backwards = brainOrientation(
    mirrored.map((n) =>
      node(n.name, [n.bounds.center[0], 3 - n.bounds.center[1], -n.bounds.center[2]]),
    ),
  );
  assert.match(checkBrain(backwards, decision).join(), /does not face the front.*upside down/);
});

test('displayName capitalises and turns Title Case labels into sentence case', () => {
  assert.equal(
    displayName('left Lateral Basal Bronchopulmonary Segment', 'x'),
    'Left lateral basal bronchopulmonary segment',
  );
  assert.equal(displayName('marginal artery of Drummond', 'x'), 'Marginal artery of Drummond');
  assert.equal(displayName('', 'VH_F_left_ovary'), 'Left ovary');
});

// ---------------------------------------------------------------------------------------
// Geometry

test('bakeTransform applies translation, rotation and scale; a mirror flips the winding', () => {
  // Column-major: rotate 90° about Z, scale 2, then translate (1, 2, 3).
  const m = [0, 2, 0, 0, -2, 0, 0, 0, 0, 0, 2, 0, 1, 2, 3, 1];
  const { positions, indices, mirrored } = bakeTransform(
    Float32Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1]),
    Uint32Array.from([0, 1, 2]),
    m,
  );
  assert.deepEqual([...positions], [1, 4, 3, -1, 2, 3, 1, 2, 5]);
  assert.deepEqual([...indices], [0, 1, 2]);
  assert.equal(mirrored, false);
  const mirror = bakeTransform(
    Float32Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1]),
    Uint32Array.from([0, 1, 2]),
    [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
  );
  assert.deepEqual([...mirror.indices], [0, 2, 1]);
  assert.equal(mirror.mirrored, true);
});

test('frameShift puts the frame feet at y = 0 and centres X and Z (translation only)', () => {
  assert.deepEqual(
    frameShift({ min: [-0.487, -0.793, -0.219], max: [0.475, 0.865, 0.108] }),
    [0.006000000000000005, 0.793, 0.0555],
  );
});

test('checkAxes accepts the HRA axes and stops on a mirrored or upside-down body', () => {
  const node = (name, center) => ({ name, bounds: { center } });
  const body = [
    node('VH_F_cornea_L', [0.03, 0.75, 0.08]),
    node('VH_F_cornea_R', [-0.03, 0.75, 0.08]),
    node('VH_F_thoracic_vertebra_1', [0, 0.5, -0.12]),
    node('VH_F_patella_L', [0.1, -0.4, 0.02]),
  ];
  assert.ok(checkAxes(body).left > 0);
  // The Allen brain's left/right is reported separately; it must not sway the axis check.
  const withMirroredBrain = [
    ...body,
    ...Array.from({ length: 9 }, () => node('Allen_x_L', [-0.5, 0.8, 0])),
  ];
  assert.equal(checkAxes(withMirroredBrain).left, checkAxes(body).left);
  const mirrored = body.map((n) =>
    node(n.name, [-n.bounds.center[0], ...n.bounds.center.slice(1)]),
  );
  assert.throws(() => checkAxes(mirrored), /left-named parts are not at \+X/);
  const flipped = body.map((n) =>
    node(
      n.name,
      n.bounds.center.map((v) => -v),
    ),
  );
  assert.throws(() => checkAxes(flipped), /front of the body.*head is not above/);
  assert.throws(() => checkAxes([body[0]]), /Could not check the axes/);
});

test('simplifyDetail removes invisible detail but keeps small meshes and borders', () => {
  const flat = grid(40);
  const out = simplifyDetail(flat.positions, flat.indices, { error: 0.001, minTriangles: 2 });
  assert.ok(out.indices.length < flat.indices.length / 4, 'a flat grid needs few triangles');
  // Every vertex still in use, and the outline (the square's corners) kept.
  assert.equal(new Set(out.indices).size, out.positions.length / 3);
  const xs = [];
  for (let i = 0; i < out.positions.length; i += 3) xs.push(out.positions[i]);
  assert.equal(Math.min(...xs), 0);
  assert.ok(Math.abs(Math.max(...xs) - 0.1) < 1e-6);
  // A large, gently curved sheet: the absolute cap keeps more of it than the relative error.
  const sheet = grid(60, 1.5);
  for (let i = 0; i < sheet.positions.length; i += 3) {
    sheet.positions[i + 2] =
      0.01 * Math.sin(sheet.positions[i] * 8) * Math.cos(sheet.positions[i + 1] * 8);
  }
  const relativeOnly = simplifyDetail(sheet.positions, sheet.indices, {
    error: 0.001,
    minTriangles: 2,
  });
  const capped = simplifyDetail(sheet.positions, sheet.indices, {
    error: 0.001,
    maxAbsoluteError: 0.0002,
    minTriangles: 2,
  });
  assert.ok(capped.indices.length > relativeOnly.indices.length);
  const small = box([0, 0, 0]);
  assert.equal(simplifyDetail(small.positions, small.indices).indices, small.indices);
});

test('pointTriangleDistance and the surface patch check', () => {
  const [a, b, c] = [
    [0, 0, 0],
    [1, 0, 0],
    [0, 1, 0],
  ];
  assert.equal(pointTriangleDistance([0.2, 0.2, 0.5], a, b, c), 0.5);
  assert.equal(pointTriangleDistance([-1, 0, 0], a, b, c), 1);
  assert.ok(Math.abs(pointTriangleDistance([1, 1, 0], a, b, c) - Math.SQRT1_2) < 1e-12);

  // A coarse organ surface and a finer patch cut from it (vertices not shared): on it.
  const organ = grid(2);
  const patch = grid(7, 0.05, 0.0002);
  assert.equal(shareOnSurface(patch, triangleCells(organ)), 1);
  assert.equal(shareOnSurface(grid(7, 0.05, 0.003), triangleCells(organ)), 0);
  const element = (id, concept, mesh, nodeType) => ({
    id,
    concept,
    nodeType,
    ...mesh,
    bounds: {
      min: [0, 0, Math.min(...mesh.positions.filter((_, i) => i % 3 === 2))],
      max: [0.1, 0.1, Math.max(...mesh.positions.filter((_, i) => i % 3 === 2))],
    },
  });
  const found = findPatchesOnSurfaces([
    element('organ', 'FMA:1', organ, 'mesh'),
    element('patch', 'FMA:2', patch, 'surface'),
  ]);
  assert.equal(found.length, 1);
  assert.equal(found[0].patch.id, 'patch');
  assert.equal(found[0].on.id, 'organ');
});

test('sideOfName and sideConflicts flag a label that names the other side', () => {
  assert.equal(sideOfName('VH_F_pulmonary_vein_R_inf'), 'right');
  assert.equal(sideOfName('VH_F_medial_condyle_of_left_femur_inf'), 'left');
  assert.equal(sideOfName('Left inferior pulmonary vein'), 'left');
  assert.equal(sideOfName('Lactiferous sinus'), null);
  const s = (id, name, nodes, x) => ({ id, name, nodes, bounds: { center: [x, 1, 0] } });
  const found = sideConflicts([
    s('FMA:1', 'Left inferior pulmonary vein', ['VH_F_pulmonary_vein_R_inf'], -0.02),
    s('FMA:2', 'Left ovary', ['VH_F_left_ovary'], 0.05),
    s('FMA:3', 'Right round ligament', ['VH_F_right_round_ligament'], 0.03),
  ]);
  assert.deepEqual(
    found.map((f) => [f.id, f.node, f.position]),
    [
      ['FMA:1', 'right', 'right'],
      ['FMA:3', 'right', 'left'],
    ],
  );
});

// ---------------------------------------------------------------------------------------
// Systems and overrides

test('explainHraSystem: ASCT+B organ first, HRA group second, names last', () => {
  assert.deepEqual(
    explainHraSystem({ name: 'VH_F_cornea_L', organ: '#VHFLeftEye', group: 'VH_F_nervous_system' }),
    {
      system: 'sense-organs',
      rule: 'ASCT+B organ "VHFLeftEye"',
    },
  );
  assert.equal(explainHraSystem({ name: 'x', organ: '#VHFHeartV1.1' }).system, 'cardiovascular');
  assert.equal(
    explainHraSystem({ name: 'x', organ: '#VHFLeftPalatineTonsil' }).system,
    'lymphatic',
  );
  assert.deepEqual(explainHraSystem({ name: 'x', organ: null, group: 'VH_F_urinary_system' }), {
    system: 'urinary',
    rule: 'HRA group "VH_F_urinary_system"',
  });
  assert.equal(
    explainHraSystem({
      name: 'VH_F_anterior_cruciate_enthesis_R',
      organ: null,
      group: 'VH_F_lower_limb',
    }).system,
    'skeletal',
  );
  assert.equal(explainHraSystem({ name: 'x', organ: '#VHFNewOrgan' }).system, null);
  assert.equal(
    organKey('##VHFEpiploicAppendageOfTransverseColon'),
    'VHFEpiploicAppendageOfTransverseColon',
  );
  assert.equal(organKey('#VHFLungV1.2'), 'VHFLung');
});

test('parseHraOverrides accepts decisions with reasons and lists every problem', () => {
  const ok = parseHraOverrides({
    nodes: {
      VH_F_amnion: { exclude: true, reason: 'outside the body' },
      VH_F_skin: { id: 'FMA:7163', reason: 'expert mapping' },
    },
    structures: { 'FMA:1': { region: 'abdomen', reason: 'r' } },
    allowedOverlaps: [{ ids: ['FMA:2', 'FMA:1'], reason: 'r' }],
  });
  assert.equal(ok.nodes.get('VH_F_skin').id, 'FMA:7163');
  const more = parseHraOverrides({
    brain: { sides: 'unconfirmed-mirrored', reason: 'mirrored' },
    nodes: {
      VH_F_lad: { id: 'hra-female-lad', en: 'Left anterior descending artery', reason: 'r' },
      VH_F_rv: { acknowledge: ['side'], reason: 'heart' },
    },
  });
  assert.equal(more.brain.sides, 'unconfirmed-mirrored');
  assert.deepEqual(more.nodes.get('VH_F_rv').acknowledge, ['side']);
  assert.throws(
    () =>
      parseHraOverrides({
        brain: { sides: 'fine' },
        nodes: {
          x: { exclude: true, en: 'X', reason: 'r' },
          y: { acknowledge: ['colour'], reason: 'r' },
          z: { acknowledge: ['side'], id: 'FMA:1', reason: 'r' },
        },
      }),
    (error) => {
      for (const p of [
        'brain: sides must be "unconfirmed-mirrored"',
        'brain: needs a reason',
        'nodes["x"]: en (a name) goes with an id',
        'nodes["y"]: acknowledge must list',
        'nodes["z"]: needs exactly one of',
      ]) {
        assert.ok(error.message.includes(p), p);
      }
      return true;
    },
  );
  assert.deepEqual(ok.allowedOverlaps[0].ids, ['FMA:1', 'FMA:2']);
  assert.throws(
    () =>
      parseHraOverrides({
        extra: 1,
        nodes: { a: { exclude: true, id: 'FMA:1' }, b: { id: 'femur', reason: 'r' } },
        structures: {
          femur: { exclude: true, en: 'x' },
          'FMA:2': { system: 'bones', reason: 'r' },
        },
        allowedOverlaps: [{ ids: ['a'] }],
      }),
    (error) => {
      for (const p of [
        'unknown key "extra"',
        'nodes["a"]: needs exactly one of',
        'nodes["b"]: id must be a structure ID',
        'structures["femur"]: not a structure ID',
        'cannot also have en',
        'system must be one of',
        'allowedOverlaps[0]: ids must be two',
        'allowedOverlaps[0]: needs a reason',
      ]) {
        assert.ok(error.message.includes(p), p);
      }
      return true;
    },
  );
});

// ---------------------------------------------------------------------------------------
// The whole import on a tiny synthetic body

test('importHraFemale: checksums, baked transforms, translation, ADR 0008 IDs, joins, content', async () => {
  const paths = await makeDownload();
  try {
    const result = await importHraFemale(paths);

    // Skin node transform baked, then translated: skin feet at y = 0, centred in X and Z.
    assert.deepEqual(result.transformed, ['VH_F_skin']);
    assert.ok(Math.abs(result.height - 1.7) < 1e-6);
    assert.deepEqual(
      result.shift.map((v) => Math.round(v * 1e6) / 1e6 + 0),
      [0, 0.8, 0.05],
    );
    const skin = result.nodes.find((n) => n.node === 'VH_F_skin');
    assert.ok(Math.abs(skin.bounds.min[1]) < 1e-6);
    assert.ok(Math.abs(skin.bounds.center[0]) < 1e-6 && Math.abs(skin.bounds.center[2]) < 1e-6);

    // ADR 0008: FMA first, then UBERON, then a set-scoped ID; nothing is skipped.
    assert.deepEqual(result.skipped, []);
    const idOf = (node) => result.structures.find((s) => s.nodes.includes(node)).id;
    assert.equal(idOf('VH_F_skin'), 'UBERON:0002097');
    assert.equal(idOf('VH_F_thoracic_vertebra_1'), 'UBERON:0004626');
    assert.equal(idOf('Allen_thalamus_L'), 'hra-female-allen-thalamus-l');
    const vertebra = result.structures.find((s) => s.id === 'UBERON:0004626');
    assert.deepEqual([vertebra.system, vertebra.region], ['skeletal', 'back']);
    assert.deepEqual(result.normalisedIds, [
      { node: 'VH_F_cornea_R', from: 'FMA:058239', to: 'FMA:58239' },
    ]);
    const meniscus = result.structures.find((s) => s.id === 'FMA:64019');
    assert.deepEqual(meniscus.nodes, ['VH_F_meniscus_L', 'VH_F_meniscus_R']);
    assert.equal(meniscus.system, 'skeletal');
    assert.equal(meniscus.region, 'lower-limb');
    assert.equal(result.structures.find((s) => s.id === 'FMA:58240').system, 'sense-organs');

    // Content: draft entries citing HRA, sorted FMA, UBERON, set-scoped.
    const content = JSON.parse(await readFile(paths.contentFile, 'utf8'));
    assert.deepEqual(
      content.structures.map((s) => s.id),
      [
        'FMA:24486',
        'FMA:24487',
        'FMA:58239',
        'FMA:58240',
        'FMA:64019',
        'UBERON:0002097',
        'UBERON:0004626',
        'hra-female-allen-thalamus-l',
      ],
    );
    assert.equal(content.structures.at(-1).names.en, 'Left thalamus');
    assert.deepEqual(content.structures[0], {
      id: 'FMA:24486',
      names: { en: 'Right patella' },
      system: 'skeletal',
      region: 'lower-limb',
      sources: [SOURCE],
      review: { status: 'draft' },
    });

    // One GLB per system x region; every mesh node carries its structure ID.
    assert.deepEqual((await readdir(paths.glbDir)).sort(), [
      'integumentary__whole-body.glb',
      'nervous__head-neck.glb',
      'sense-organs__head-neck.glb',
      'skeletal__back.glb',
      'skeletal__lower-limb.glb',
    ]);
    const doc = await (await createIO()).read(join(paths.glbDir, 'skeletal__lower-limb.glb'));
    const ids = doc
      .getRoot()
      .listNodes()
      .map((n) => n.getExtras().structureId)
      .sort();
    assert.deepEqual(ids, ['FMA:24486', 'FMA:24487', 'FMA:64019']);
    const normals = doc.getRoot().listMeshes()[0].listPrimitives()[0].getAttribute('NORMAL');
    assert.ok(normals, 'normals recomputed');

    // The report renders from the result.
    const report = formatHraReport(result, {
      atlas: { chunks: {} },
      systems: [{ id: 'skeletal', defaultVisible: true }],
      budgets: { models: { chunkMaxKb: 3072, defaultLowDetailTotalMaxKb: 1024 } },
      defaultLowDetailKb: 0,
      lowDetail: { ratio: 0.1, error: 0.02 },
    });
    assert.match(report, /Structures shipped .*\| 8 /);
    assert.match(report, /Structures with a set-scoped ID .*\| 1 /);
  } finally {
    await rm(paths.dir, { recursive: true, force: true });
  }
});

test('importHraFemale applies node and structure decisions, and keeps human edits', async () => {
  const paths = await makeDownload({
    nodes: {
      VH_F_patella_R: { exclude: true, reason: 'test' },
      VH_F_skin: { id: 'FMA:7163', reason: 'expert mapping' },
    },
    structures: { 'FMA:24487': { en: 'Kneecap', reason: 'test' } },
  });
  try {
    const first = await importHraFemale(paths);
    assert.ok(first.skipped.some((s) => s.node === 'VH_F_patella_R' && s.reason === 'excluded'));
    const skin = first.structures.find((s) => s.id === 'FMA:7163');
    assert.equal(skin.system, 'integumentary');
    assert.equal(skin.region, 'whole-body');
    const content = JSON.parse(await readFile(paths.contentFile, 'utf8'));
    assert.equal(content.structures.find((s) => s.id === 'FMA:24487').names.en, 'Kneecap');

    // A human edits a region and adds a Latin name; the next import keeps both.
    const cornea = content.structures.find((s) => s.id === 'FMA:58240');
    cornea.region = 'head-neck';
    cornea.names.la = 'Cornea sinistra';
    const meniscus = content.structures.find((s) => s.id === 'FMA:64019');
    meniscus.region = 'pelvis';
    await writeFile(paths.contentFile, JSON.stringify(content));
    const second = await importHraFemale(paths);
    const after = JSON.parse(await readFile(paths.contentFile, 'utf8'));
    assert.equal(after.structures.find((s) => s.id === 'FMA:58240').names.la, 'Cornea sinistra');
    assert.equal(after.structures.find((s) => s.id === 'FMA:64019').region, 'pelvis');
    assert.ok(second.groups.some((g) => g.file === 'skeletal__pelvis.glb'));
  } finally {
    await rm(paths.dir, { recursive: true, force: true });
  }
});

test('importHraFemale stops on a side conflict unless acknowledged; stale acknowledgements stop it', async () => {
  const swapped = CROSSWALK.replace(
    'VH_F_patella_L,FMA:24487,Left patella',
    'VH_F_patella_L,FMA:24487,Right patella',
  );
  let paths = await makeDownload(undefined, { crosswalk: swapped });
  try {
    await assert.rejects(
      importHraFemale(paths),
      /FMA:24487 "Right patella" names the right side, but its node is left/,
    );
  } finally {
    await rm(paths.dir, { recursive: true, force: true });
  }
  paths = await makeDownload(
    { nodes: { VH_F_patella_L: { acknowledge: ['side'], reason: 'expert to check' } } },
    { crosswalk: swapped },
  );
  try {
    const result = await importHraFemale(paths);
    assert.deepEqual(
      result.sides.map((c) => [c.id, c.reason]),
      [['FMA:24487', 'expert to check']],
    );
  } finally {
    await rm(paths.dir, { recursive: true, force: true });
  }
  paths = await makeDownload({
    nodes: { VH_F_patella_L: { acknowledge: ['side'], reason: 'no longer true' } },
  });
  try {
    await assert.rejects(importHraFemale(paths), /acknowledges a side conflict it no longer has/);
  } finally {
    await rm(paths.dir, { recursive: true, force: true });
  }
});

test('importHraFemale: shared IDs need a decision, and exclusions never change other IDs', async () => {
  // The right patella carries the left patella's sided label and ID (a crosswalk error).
  const shared = CROSSWALK.replace(
    'VH_F_patella_R,FMA:24486,Right patella',
    'VH_F_patella_R,FMA:24487,Left patella',
  );
  const sharedAsctb = ASCTB.replace(
    'VH_F_patella_R,Right patella,FMA:24486',
    'VH_F_patella_R,Left patella,FMA:24487',
  );
  for (const overrides of [
    undefined,
    { nodes: { VH_F_patella_L: { exclude: true, reason: 'excluding the other node' } } },
  ]) {
    const paths = await makeDownload(overrides, { crosswalk: shared, asctb: sharedAsctb });
    try {
      await assert.rejects(
        importHraFemale(paths),
        /FMA:24487 "Left patella" \(sided label on nodes of both sides.*VH_F_patella_R \(suggested hra-female-patella-r\)/,
      );
    } finally {
      await rm(paths.dir, { recursive: true, force: true });
    }
  }
  const paths = await makeDownload(
    {
      nodes: {
        VH_F_patella_R: { id: 'hra-female-patella-r', en: 'Right patella', reason: 'error' },
      },
    },
    { crosswalk: shared, asctb: sharedAsctb },
  );
  try {
    const result = await importHraFemale(paths);
    assert.ok(
      result.structures.some((s) => s.id === 'hra-female-patella-r' && s.name === 'Right patella'),
    );
  } finally {
    await rm(paths.dir, { recursive: true, force: true });
  }
});

test('importHraFemale stops before reading data that does not match the checksums', async () => {
  const paths = await makeDownload();
  try {
    await writeFile(
      join(paths.rawDir, HRA_FEMALE.crosswalk),
      CROSSWALK.replace('FMA:24487', 'FMA:1'),
    );
    await assert.rejects(importHraFemale(paths), /crosswalk\.csv: expected sha256/);
    await assert.rejects(
      importHraFemale({ ...paths, glbDir: join(paths.dir, 'elsewhere') }),
      /Refusing to delete/,
    );
  } finally {
    await rm(paths.dir, { recursive: true, force: true });
  }
});

test('importHraFemale stops on an override for a node the GLB does not have', async () => {
  const paths = await makeDownload({ nodes: { VH_F_heart: { exclude: true, reason: 'r' } } });
  try {
    await assert.rejects(importHraFemale(paths), /node VH_F_heart is not in the GLB/);
  } finally {
    await rm(paths.dir, { recursive: true, force: true });
  }
});

test('report table pads columns as Prettier does', () => {
  assert.deepEqual(table(['A', 'Bee'], [['x', 'y|z']]), [
    '| A   | Bee  |',
    '| --- | ---- |',
    '| x   | y\\|z |',
  ]);
});

// ---------------------------------------------------------------------------------------
// The driver

/** Paths for runHraFemale in a temporary folder, with a previously published set. */
async function makeRun() {
  const paths = await makeDownload();
  const modelsRoot = join(paths.dir, 'models');
  const modelsDir = join(modelsRoot, 'hra-female');
  await mkdir(modelsDir, { recursive: true });
  await writeFile(join(modelsDir, 'old.glb'), 'previous build');
  const systemsFile = join(paths.dir, 'systems.json');
  await writeFile(
    systemsFile,
    JSON.stringify({ systems: [{ id: 'skeletal', defaultVisible: true }] }),
  );
  const budgetsFile = join(paths.dir, 'budgets.json');
  const budgets = (max) =>
    JSON.stringify({ models: { chunkMaxKb: 3072, defaultLowDetailTotalMaxKb: max } });
  await writeFile(budgetsFile, budgets(1024));
  return {
    ...paths,
    budgets,
    run: {
      rawDir: paths.rawDir,
      checksumFile: paths.checksumFile,
      overridesFile: paths.overridesFile,
      outRoot: paths.outRoot,
      modelsRoot,
      modelsDir,
      contentFile: paths.contentFile,
      atlasFile: join(paths.dir, 'hra-female.atlas.json'),
      lastImportFile: paths.lastImportFile,
      reportFile: join(paths.dir, 'report.md'),
      systemsFile,
      budgetsFile,
      maleContentFile: join(paths.dir, 'no-male.json'),
    },
  };
}

test('runHraFemale builds, checks budgets and publishes everything together', async () => {
  const t = await makeRun();
  try {
    const { problems, manifest } = await runHraFemale(t.run, () => {});
    assert.deepEqual(problems, []);
    const published = await readdir(t.run.modelsDir);
    assert.ok(published.includes('manifest.json'));
    assert.ok(!published.includes('old.glb'), 'the old build is replaced');
    assert.equal(published.filter((f) => f.endsWith('.glb')).length, manifest.chunks.length);
    const atlas = JSON.parse(await readFile(t.run.atlasFile, 'utf8'));
    assert.match(atlas.$comment, /pnpm assets:hra-female/);
    assert.ok(Object.keys(atlas.structures).includes('hra-female-allen-thalamus-l'));
    assert.match(await readFile(t.run.reportFile, 'utf8'), /# Human Reference Atlas female body/);
    assert.equal(JSON.parse(await readFile(t.run.contentFile, 'utf8')).structures.length, 8);
  } finally {
    await rm(t.dir, { recursive: true, force: true });
  }
});

test('runHraFemale publishes nothing when a budget breaks', async () => {
  const t = await makeRun();
  try {
    await writeFile(t.run.budgetsFile, t.budgets(0));
    const { problems } = await runHraFemale(t.run, () => {});
    assert.match(problems.join(), /Default low-detail total/);
    assert.deepEqual(await readdir(t.run.modelsDir), ['old.glb']);
    await assert.rejects(readFile(t.run.contentFile), /ENOENT/);
  } finally {
    await rm(t.dir, { recursive: true, force: true });
  }
});

test('publish restores the previous folder and files when a step fails', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hra-publish-'));
  try {
    const stage = join(dir, 'stage');
    const chunksDir = join(stage, 'chunks');
    const modelsDir = join(dir, 'models', 'hra-female');
    await mkdir(chunksDir, { recursive: true });
    await mkdir(modelsDir, { recursive: true });
    await writeFile(join(chunksDir, 'new.glb'), 'new');
    await writeFile(join(modelsDir, 'old.glb'), 'old');
    await writeFile(join(stage, 'content.json'), 'new content');
    const contentFile = join(dir, 'content.json');
    await writeFile(contentFile, 'old content');
    await assert.rejects(
      publish({
        stage,
        chunksDir,
        modelsDir,
        files: [
          [join(stage, 'content.json'), contentFile],
          [join(stage, 'missing.md'), join(dir, 'report.md')],
        ],
      }),
      /previous files are restored/,
    );
    assert.deepEqual(await readdir(modelsDir), ['old.glb']);
    assert.equal(await readFile(contentFile, 'utf8'), 'old content');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
