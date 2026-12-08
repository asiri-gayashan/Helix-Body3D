// Imports BodyParts3D 4.0 (DBCLS, CC BY 4.0) into the inputs build-chunks.mjs expects.
//
// Input:  the official download in one folder: the OBJ zip archives and the six text files
//         (parts lists, inclusion relation lists, element parts).
// Output: - <glbDir>/<system>__<region>[__<part>].glb, one mesh node per structure, named and
//           tagged with its structure ID (FMA:<number>)
//         - <contentFile>: draft names for every structure (review status "draft")
//
// What it does, without Blender:
//   1. reads every element OBJ, and the FMA concept and English name in its header
//   2. merges elements of the same concept into one mesh (one tappable structure)
//   3. finds each concept's body system from the IS-A and PART-OF trees
//   4. converts millimetres, Z-up to metres, Y-up, facing +Z, feet at y = 0
//   5. finds each structure's region from where it sits in the body
//   6. groups by system x region, splitting groups that would break the 3 MB chunk budget
//
// Usage: node scripts/import-bodyparts3d.mjs <rawDir> <glbDir> <contentFile>

import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Document } from '@gltf-transform/core';
import { unzipSync } from 'fflate';
import { createIO } from './build-chunks.mjs';

export const SOURCE_CREDIT =
  'BodyParts3D, © The Database Center for Life Science, licensed under CC BY 4.0 (modified)';
const SOURCE = {
  title: 'BodyParts3D 4.0, The Database Center for Life Science (CC BY 4.0)',
  url: 'https://dbarchive.biosciencedbc.jp/en/bodyparts3d/',
};

/** Triangles per GLB before a group is split (keeps compressed chunks well under 3 MB). */
export const MAX_TRIANGLES_PER_PART = 350_000;

// ---------------------------------------------------------------------------------------
// Text files

/** Reads a tab-separated BodyParts3D table, skipping the header row. */
export function readTable(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells = line.split('\t').map((c) => c.trim());
    if (!/^FMA\d+$/.test(cells[0] ?? '')) continue; // header or comment
    rows.push(cells);
  }
  return rows;
}

/** `FMA1234` → `FMA:1234` (our structure ID format). */
export const toStructureId = (fma) => `FMA:${fma.replace(/^FMA/, '')}`;

// ---------------------------------------------------------------------------------------
// OBJ

/**
 * Parses a BodyParts3D element OBJ: positions, triangles (polygons are fanned), and the
 * concept ID and English name from the header comments.
 */
export function parseObj(text) {
  const positions = [];
  const indices = [];
  let conceptId = null;
  let name = null;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('v ')) {
      const p = line.split(/\s+/);
      positions.push(Number(p[1]), Number(p[2]), Number(p[3]));
    } else if (line.startsWith('f ')) {
      const vertexCount = positions.length / 3;
      const corners = line
        .split(/\s+/)
        .slice(1)
        .map((token) => {
          const i = Number.parseInt(token, 10); // "12", "12/3", "12//4", "12/3/4"
          return i < 0 ? vertexCount + i : i - 1;
        });
      for (let k = 1; k + 1 < corners.length; k++) {
        indices.push(corners[0], corners[k], corners[k + 1]);
      }
    } else if (line.startsWith('#')) {
      conceptId ??= /\b(FMA\d+)\b/.exec(line)?.[1] ?? null;
      const named = /english\s*name\s*:\s*(.+)$/i.exec(line);
      if (named) name = named[1].trim();
    }
  }
  return { positions, indices, conceptId, name };
}

/** Reads every `.obj` from the zip archives (or already-extracted folders) in rawDir. */
async function readElementObjs(rawDir) {
  const elements = new Map(); // element file id (e.g. FJ1234) → OBJ text
  const take = (path, bytes) => {
    const id = basename(path, '.obj');
    if (!elements.has(id)) elements.set(id, new TextDecoder().decode(bytes));
  };
  const entries = await readdir(rawDir, { withFileTypes: true });
  for (const entry of entries) {
    const path = join(rawDir, entry.name);
    if (entry.isFile() && entry.name.endsWith('.zip')) {
      const files = unzipSync(await readFile(path), { filter: (f) => f.name.endsWith('.obj') });
      for (const [name, bytes] of Object.entries(files)) take(name, bytes);
    } else if (entry.isDirectory()) {
      for (const file of await readdir(path, { recursive: true })) {
        if (String(file).endsWith('.obj')) take(String(file), await readFile(join(path, file)));
      }
    }
  }
  return elements;
}

// ---------------------------------------------------------------------------------------
// Body systems

/**
 * Rules tried on a concept's own name, then on its ancestors nearest first (IS-A and
 * PART-OF trees). For each name the first matching rule wins, so order matters: vessels and
 * nerves before muscles (a "nerve to a muscle" is a nerve), muscles before organs (a "muscle
 * of the tongue" is a muscle), and bones last. Patterns match word starts, so "cerebr" also
 * matches "cerebral". Results are drafts for the anatomy expert to check.
 */
export const SYSTEM_RULES = [
  ['integumentary', /\b(skin|integument|eyebrow|hair\b)/],
  [
    'cardiovascular',
    /\b(heart|cardiac|arter|aort|vein|venous|vena\b|venae|blood vessel|vascular|atrium|ventricle of heart|pericardi|sinus of dura|dural venous|coronary)/,
  ],
  [
    'nervous',
    /\b(nerve|neural|neuraxis|brain|cerebr|cerebell|spinal cord|ganglion|plexus|gyrus|thalam|hypothalam|pons\b|midbrain|medulla oblongata|nervous|telencephal|diencephal|mesencephal|encephal|forebrain|hindbrain|white matter|gr[ae]y matter|commissure|fornix|collicul|mammillary|corpus callosum|hippocamp|amygdal|caudate nucleus|putamen|pallid|lentiform|claustrum|insula\b|cingul|cuneus|uncus|geniculate|optic chiasm|optic tract|stria\b|stria terminalis|interpeduncular|lamina terminalis|interventricular foramen|ventricle of brain|lateral ventricle|third ventricle|fourth ventricle|choroid plexus|septum pellucidum|pineal)/,
  ],
  [
    'respiratory',
    /\b(vocal ligament|cricothyroid ligament|thyrohyoid ligament|hyo-epiglottic|cuneiform cartilage|arytenoid cartilage)/,
  ],
  [
    'skeletal',
    /\b(bones?\b|vertebra\b|rib\b|phalanx|costal cartilage|sternum|skull\b|interosseous membrane|ligament|meniscus|intervertebral dis[ck]|articular dis[ck]|joint capsule)/,
  ],
  [
    'muscular',
    /\b(muscle|muscul(?!oskeletal)|tendon|tendin|aponeuros|retinacul|fascia|raphe|linea alba|trapezius|levator|lumbrical|interosse|intercostal|diaphragm|sphincter|constrictor|tensor|rectus\b|oblique\b|aryepiglott|crico-arytenoid|thyro-arytenoid|oblique arytenoid|transverse arytenoid)/,
  ],
  [
    'sense-organs',
    /\b(eyeball|eye\b|lens\b|cornea|retina|sclera|choroid\b|iris\b|ciliary body|ear\b|auricle|cochlea|auditory ossicle|malleus|incus|stapes|semicircular|tympanic|lacrimal|olfactory epithelium)/,
  ],
  ['endocrine', /\b(thyroid gland|parathyroid|adrenal|suprarenal|pituitary|hypophysis)/],
  ['lymphatic', /\b(spleen|thymus|lymph|tonsil)/],
  [
    'respiratory',
    /\b(lung|bronch|trachea|larynx|laryng|thyroid cartilage|cricoid|arytenoid|epiglott|corniculate|pleura|respiratory|nasal cavity|conus elasticus|thyrohyoid membrane)/,
  ],
  ['urinary', /\b(kidney|renal|ureter|urinary|bladder)/],
  [
    'reproductive',
    /\b(testis|testes|epididym|deferen|seminal|prostat|penis|corpus cavernosum|corpus spongiosum|scrot|ovar|uter|vagin|genital|spermatic)/,
  ],
  [
    'digestive',
    /\b(tooth|teeth|incisor|canine tooth|premolar|molar|tongue|lip\b|gingiva|palate|pharyn|esophag|oesophag|stomach|duoden|jejun|ileum|ileal|intestin|colon|cecum|caecum|appendix|rectum|anal canal|liver|hepat|gallbladder|bile|biliary|pancrea|salivary|parotid|submandibular gland|sublingual gland|alimentary|digestive|peritone|mesenter|omentum)/,
  ],
  [
    'skeletal',
    /\b(bone|skelet|vertebra|rib\b|ribs\b|sternum|skull|cran|mandible|maxilla|clavicle|scapula|humerus|radius|ulna|carpal|carpus|metacarp|phalan|pelvis|hip bone|femur|patella|tibia|fibula|tarsal|metatars|sacrum|coccyx|cartilage|hyoid)/,
  ],
];

/** Breadth-first ancestors (nearest first) using both trees. */
function ancestorsOf(id, parents) {
  const seen = new Set([id]);
  const order = [];
  let frontier = [id];
  while (frontier.length > 0) {
    const next = [];
    for (const current of frontier) {
      for (const parent of parents.get(current) ?? []) {
        if (seen.has(parent)) continue;
        seen.add(parent);
        order.push(parent);
        next.push(parent);
      }
    }
    frontier = next;
  }
  return order;
}

/**
 * Finds a concept's body system. Bone names are tried last, across the whole chain, because
 * many muscles are named after bones ("extensor carpi ulnaris", "tibialis anterior").
 */
export function classifySystem(id, names, parents) {
  const chain = [id, ...ancestorsOf(id, parents)]
    .map((c) => names.get(c)?.toLowerCase())
    .filter(Boolean);
  const boneRule = SYSTEM_RULES.at(-1);
  for (const rules of [SYSTEM_RULES.slice(0, -1), [boneRule]]) {
    for (const name of chain) {
      for (const [system, pattern] of rules) if (pattern.test(name)) return system;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------
// Orientation and regions

function boundsOf(positions) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const v = positions[i + a];
      if (v < min[a]) min[a] = v;
      if (v > max[a]) max[a] = v;
    }
  }
  return { min, max, center: min.map((m, a) => (m + max[a]) / 2) };
}

/**
 * BodyParts3D is in millimetres with Z up. Works out from the data which way the body
 * faces and which side is left, then returns a rotation (never a mirror) that puts the
 * body Y-up, facing +Z, with its left side at +X, as three.js expects.
 */
export function detectOrientation(structures) {
  const meanCenter = (filter, axis) => {
    const picked = structures.filter(filter);
    if (picked.length === 0) return null;
    return picked.reduce((sum, s) => sum + s.bounds.center[axis], 0) / picked.length;
  };
  const leftX = meanCenter((s) => /^left /i.test(s.name), 0);
  const rightX = meanCenter((s) => /^right /i.test(s.name), 0);
  const frontY = meanCenter((s) => /sternum|patella/i.test(s.name), 1);
  const backY = meanCenter((s) => /vertebra|sacrum/i.test(s.name), 1);
  if ([leftX, rightX, frontY, backY].some((v) => v === null)) {
    throw new Error('Could not work out the orientation: left/right or front/back parts missing');
  }
  const frontIsMinusY = frontY < backY;
  const leftIsPlusX = leftX > rightX;
  // Facing -Y: (x, y, z) → (x, z, -y). Facing +Y: (x, y, z) → (-x, z, y). Both are rotations.
  const facing = frontIsMinusY ? ([x, y, z]) => [x, z, -y] : ([x, y, z]) => [-x, z, y];
  const leftOk = frontIsMinusY ? leftIsPlusX : !leftIsPlusX;
  if (!leftOk) {
    throw new Error('Left and right would be mirrored; the data does not match the expected axes');
  }
  return { facing, frontIsMinusY, leftIsPlusX };
}

/**
 * Region from where a structure sits, as fractions of body height H (feet at 0), with a few
 * name rules where position alone misleads. Measured on BodyParts3D (H = 1.73 m): clavicle
 * 0.82 H, fifth cervical vertebra 0.86 H, stomach 0.68 H, hip bone 0.54 H, femur 0.39 H;
 * the humerus sits 0.11 H from the midline and the hands 0.15 H.
 */
export function classifyRegion({ min, max, center }, height, system, name = '') {
  const [x, y, z] = center;
  const h = y / height;
  const side = Math.abs(x) / height;
  const depth = z / height; // + is the front of the body
  const n = name.toLowerCase();

  if ((max[1] - min[1]) / height > 0.5) return 'whole-body';
  if (/\b(vertebra|sacrum|coccyx|intervertebral)/.test(n)) return 'back';
  if (/\b(rib\b|costal cartilage|sternum|manubrium|xiphoid)/.test(n)) return 'thorax';
  if (/\b(scapula|clavicle)/.test(n)) return 'upper-limb';
  if (system === 'reproductive') return 'pelvis';

  if (side > 0.12 || (side > 0.09 && h > 0.47 && h < 0.84)) return 'upper-limb';
  if (h > 0.835) return 'head-neck';
  if (h < 0.47) return 'lower-limb';
  if (system === 'muscular' && h < 0.56 && side > 0.04) return 'lower-limb'; // hip and gluteal
  if (system === 'muscular' && depth < -0.035 && side < 0.06) return 'back';
  if (system === 'digestive' && h > 0.56 && h < 0.74 && !/esophag/.test(n)) return 'abdomen';
  if (h > 0.7) return 'thorax';
  if (h > 0.56) return 'abdomen';
  return 'pelvis';
}

// ---------------------------------------------------------------------------------------
// Geometry

/**
 * Joins vertices that sit at the same place (within 1 µm). Some BodyParts3D meshes repeat
 * vertices along seams; joined meshes get smooth normals and simplify much better.
 */
export function mergeVertices(positions, indices) {
  const remap = new Uint32Array(positions.length / 3);
  const seen = new Map();
  const merged = [];
  for (let v = 0; v < remap.length; v++) {
    const x = positions[v * 3];
    const y = positions[v * 3 + 1];
    const z = positions[v * 3 + 2];
    const key = `${Math.round(x * 1e6)},${Math.round(y * 1e6)},${Math.round(z * 1e6)}`;
    let index = seen.get(key);
    if (index === undefined) {
      index = merged.length / 3;
      seen.set(key, index);
      merged.push(x, y, z);
    }
    remap[v] = index;
  }
  const out = new Uint32Array(indices.length);
  let n = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = remap[indices[i]];
    const b = remap[indices[i + 1]];
    const c = remap[indices[i + 2]];
    if (a === b || b === c || a === c) continue; // collapsed triangle
    out[n++] = a;
    out[n++] = b;
    out[n++] = c;
  }
  return { positions: Float32Array.from(merged), indices: out.slice(0, n) };
}

/** Area-weighted smooth normals. */
function computeNormals(positions, indices) {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3;
    const b = indices[i + 1] * 3;
    const c = indices[i + 2] * 3;
    const abx = positions[b] - positions[a];
    const aby = positions[b + 1] - positions[a + 1];
    const abz = positions[b + 2] - positions[a + 2];
    const acx = positions[c] - positions[a];
    const acy = positions[c + 1] - positions[a + 1];
    const acz = positions[c + 2] - positions[a + 2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    for (const v of [a, b, c]) {
      normals[v] += nx;
      normals[v + 1] += ny;
      normals[v + 2] += nz;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= length;
    normals[i + 1] /= length;
    normals[i + 2] /= length;
  }
  return normals;
}

function writeGroupDocument(structures) {
  const document = new Document();
  const buffer = document.createBuffer();
  const scene = document.createScene();
  const accessor = (type, array) =>
    document.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  for (const s of structures) {
    const primitive = document
      .createPrimitive()
      .setAttribute('POSITION', accessor('VEC3', s.positions))
      .setAttribute('NORMAL', accessor('VEC3', computeNormals(s.positions, s.indices)))
      .setIndices(accessor('SCALAR', s.indices));
    const mesh = document.createMesh(s.id).addPrimitive(primitive);
    scene.addChild(document.createNode(s.id).setMesh(mesh).setExtras({ structureId: s.id }));
  }
  return document;
}

// ---------------------------------------------------------------------------------------
// Main

export async function importBodyParts3D({ rawDir, glbDir, contentFile, log = console.log }) {
  const readText = async (name) => {
    const path = join(rawDir, name);
    return existsSync(path) ? readFile(path, 'utf8') : '';
  };

  // Names and trees from both the IS-A and PART-OF files.
  const names = new Map();
  for (const file of ['isa_parts_list_e.txt', 'partof_parts_list_e.txt']) {
    for (const [concept, , en] of readTable(await readText(file))) {
      if (en) names.set(concept, en);
    }
  }
  const parents = new Map();
  for (const file of ['isa_inclusion_relation_list.txt', 'partof_inclusion_relation_list.txt']) {
    for (const [parent, parentName, child, childName] of readTable(await readText(file))) {
      if (!/^FMA\d+$/.test(child ?? '')) continue;
      if (parentName && !names.has(parent)) names.set(parent, parentName);
      if (childName && !names.has(child)) names.set(child, childName);
      parents.set(child, [...(parents.get(child) ?? []), parent]);
    }
  }
  // Element file → the concepts that use it; the most specific (fewest elements) owns it.
  const elementsOfConcept = new Map();
  const conceptsOfElement = new Map();
  for (const file of ['isa_element_parts.txt', 'partof_element_parts.txt']) {
    for (const [concept, name, element] of readTable(await readText(file))) {
      if (!element) continue;
      if (name && !names.has(concept)) names.set(concept, name);
      elementsOfConcept.set(concept, new Set([...(elementsOfConcept.get(concept) ?? []), element]));
      conceptsOfElement.set(element, new Set([...(conceptsOfElement.get(element) ?? []), concept]));
    }
  }
  const ownerOf = (element) => {
    const concepts = [...(conceptsOfElement.get(element) ?? [])];
    concepts.sort((a, b) => elementsOfConcept.get(a).size - elementsOfConcept.get(b).size);
    return concepts[0] ?? null;
  };

  // 1–2. Read element meshes and merge them per concept.
  const objs = await readElementObjs(rawDir);
  if (objs.size === 0) throw new Error(`No OBJ files found in ${rawDir}`);
  log(`Read ${objs.size} element meshes`);
  const byConcept = new Map();
  for (const [element, text] of objs) {
    const obj = parseObj(text);
    const concept = obj.conceptId ?? ownerOf(element);
    if (!concept) {
      log(`  skipped ${element}: no FMA concept`);
      continue;
    }
    if (obj.name && !names.has(concept)) names.set(concept, obj.name);
    const merged = byConcept.get(concept) ?? { positions: [], indices: [], elements: [] };
    const offset = merged.positions.length / 3;
    for (const p of obj.positions) merged.positions.push(p);
    for (const i of obj.indices) merged.indices.push(i + offset);
    merged.elements.push(element);
    byConcept.set(concept, merged);
  }

  // 3. Systems.
  const structures = [];
  const unclassified = [];
  for (const [concept, mesh] of byConcept) {
    const name = names.get(concept) ?? concept;
    const system = classifySystem(concept, names, parents);
    if (!system) {
      unclassified.push(`${concept} ${name}`);
      continue;
    }
    structures.push({ concept, id: toStructureId(concept), name, system, ...mesh });
  }
  if (unclassified.length > 0) {
    log(`  ${unclassified.length} structures had no body system and were skipped:`);
    for (const line of unclassified.slice(0, 40)) log(`    ${line}`);
  }

  // 4. Orientation: rotate, scale mm → m, centre, feet at y = 0.
  for (const s of structures) s.bounds = boundsOf(s.positions);
  const orientation = detectOrientation(structures);
  const all = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (const s of structures) {
    const out = new Float32Array(s.positions.length);
    for (let i = 0; i < s.positions.length; i += 3) {
      const [x, y, z] = orientation.facing([
        s.positions[i] / 1000,
        s.positions[i + 1] / 1000,
        s.positions[i + 2] / 1000,
      ]);
      out[i] = x;
      out[i + 1] = y;
      out[i + 2] = z;
    }
    Object.assign(s, mergeVertices(out, s.indices));
    s.bounds = boundsOf(s.positions);
    for (let a = 0; a < 3; a++) {
      all.min[a] = Math.min(all.min[a], s.bounds.min[a]);
      all.max[a] = Math.max(all.max[a], s.bounds.max[a]);
    }
  }
  const shift = [-(all.min[0] + all.max[0]) / 2, -all.min[1], -(all.min[2] + all.max[2]) / 2];
  for (const s of structures) {
    for (let i = 0; i < s.positions.length; i += 3) {
      s.positions[i] += shift[0];
      s.positions[i + 1] += shift[1];
      s.positions[i + 2] += shift[2];
    }
    s.bounds = boundsOf(s.positions);
  }
  const height = all.max[1] - all.min[1];
  log(
    `Body height ${height.toFixed(3)} m; facing ${orientation.frontIsMinusY ? '-Y' : '+Y'} in source`,
  );

  // 5. Regions.
  for (const s of structures) s.region = classifyRegion(s.bounds, height, s.system, s.name);

  // 6. Groups, split by triangle count, spatially ordered (top to bottom).
  await rm(glbDir, { recursive: true, force: true });
  await mkdir(glbDir, { recursive: true });
  const groups = new Map();
  for (const s of structures) {
    const key = `${s.system}__${s.region}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const io = await createIO();
  const summary = [];
  for (const [key, members] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
    members.sort((a, b) => b.bounds.center[1] - a.bounds.center[1]);
    const parts = [[]];
    let triangles = 0;
    for (const s of members) {
      const count = s.indices.length / 3;
      if (triangles + count > MAX_TRIANGLES_PER_PART && parts.at(-1).length > 0) {
        parts.push([]);
        triangles = 0;
      }
      parts.at(-1).push(s);
      triangles += count;
    }
    for (const [index, part] of parts.entries()) {
      const file = parts.length === 1 ? `${key}.glb` : `${key}__${index + 1}.glb`;
      await io.write(join(glbDir, file), writeGroupDocument(part));
      summary.push({
        file,
        structures: part.length,
        triangles: part.reduce((sum, s) => sum + s.indices.length / 3, 0),
      });
    }
  }

  // Draft content: names from BodyParts3D; Latin names and descriptions come later,
  // written by the content agent and approved by the anatomy expert.
  const content = {
    structures: structures
      .map((s) => ({
        id: s.id,
        names: { en: s.name.charAt(0).toUpperCase() + s.name.slice(1) },
        system: s.system,
        region: s.region,
        sources: [SOURCE],
        review: { status: 'draft' },
      }))
      .sort((a, b) => Number(a.id.slice(4)) - Number(b.id.slice(4))),
  };
  await writeFile(contentFile, `${JSON.stringify(content, null, 2)}\n`);

  return { structures: structures.length, unclassified, groups: summary, height };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [rawDir, glbDir, contentFile] = process.argv.slice(2);
  if (!rawDir || !glbDir || !contentFile) {
    console.error('Usage: node scripts/import-bodyparts3d.mjs <rawDir> <glbDir> <contentFile>');
    process.exit(1);
  }
  const result = await importBodyParts3D({ rawDir, glbDir, contentFile });
  console.table(result.groups);
  console.log(`${result.structures} structures written`);
}
