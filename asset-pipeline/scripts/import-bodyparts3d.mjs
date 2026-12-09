// Imports BodyParts3D 4.0 (DBCLS, CC BY 4.0) into the inputs build-chunks.mjs expects.
//
// Input:  the official download in one folder: the OBJ zip archives and the six text files
//         (parts lists, inclusion relation lists, element parts), checked against
//         bodyparts3d.sha256; plus bodyparts3d-overrides.json (human decisions).
// Output: - <glbDir>/<system>__<region>[__<part>].glb, one mesh node per structure, named and
//           tagged with its structure ID (FMA:<number>)
//         - <contentFile>: draft names for every structure, merged with reviewed work
//         - <reportFile>: every duplicate, shared mesh and fallback the import found
//
// What it does, without Blender:
//   1. reads every element OBJ, and the FMA concept and English name in its header (a file
//      without a concept takes its mirror file's concept, else the most specific owner)
//   2. drops exact and near-duplicate element meshes of the same concept, and checks that no
//      two structures share one mesh unless the overrides file decides which one stays
//   3. merges the remaining elements of each concept into one mesh (one tappable structure)
//   4. finds each concept's body system: tissue type (IS-A), then organ membership
//      (PART-OF), then curated IS-A classes, then name rules
//   5. converts millimetres, Z-up to metres, Y-up, facing +Z, feet at y = 0
//   6. finds each structure's region from where it sits in the body
//   7. groups by system x region, splitting groups that would break the 3 MB chunk budget
//
// Usage: node scripts/import-bodyparts3d.mjs <rawDir> <glbDir> <contentFile>

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Document } from '@gltf-transform/core';
import { BodySystemIdSchema, RegionIdSchema, StructureIdSchema } from '@helix/content-schema';
import { unzipSync } from 'fflate';
import { assertInside, createIO } from './build-chunks.mjs';

/** Credit line in DBCLS's requested wording; shown in the app from the asset manifest. */
export const SOURCE_CREDIT =
  'BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International (modified)';
export const SOURCE = {
  title: 'BodyParts3D 4.0, The Database Center for Life Science (CC BY 4.0)',
  url: 'https://dbarchive.biosciencedbc.jp/en/bodyparts3d/',
};

/** Triangles per GLB before a group is split (keeps compressed chunks well under 3 MB). */
export const MAX_TRIANGLES_PER_PART = 350_000;

/** The six text files of the official download; the import stops if one is missing. */
export const EXPECTED_TEXT_FILES = [
  'isa_parts_list_e.txt',
  'partof_parts_list_e.txt',
  'isa_inclusion_relation_list.txt',
  'partof_inclusion_relation_list.txt',
  'isa_element_parts.txt',
  'partof_element_parts.txt',
];

/**
 * Uncompressed size caps checked against each zip entry's header before inflating, because
 * fflate allocates the header's `originalSize` up front. The real data: largest OBJ 14 MB,
 * all OBJs 457 MB.
 */
export const ZIP_LIMITS = { maxEntryBytes: 64 * 1024 ** 2, maxTotalBytes: 1.5 * 1024 ** 3 };

/**
 * Overlap is the shared volume of two voxelised meshes divided by their combined volume
 * (1 = the same space). Measured on BodyParts3D 4.0: duplicates score 0.87 to 1, partial
 * overlaps 0.4 to 0.7, neighbours that only touch below 0.3.
 */
export const OVERLAP = {
  /** Two meshes of the same structure this similar are one mesh twice: keep one. */
  duplicate: 0.85,
  /** Two structures sharing this much space need a decision in the overrides file. */
  shared: 0.6,
  /** Reported for review, nothing changed. */
  partial: 0.4,
  /** Only pairs whose bounding boxes overlap this much are voxelised... */
  candidateBox: 0.5,
  /** ...or where this share of the smaller box lies inside the larger one. */
  candidateInside: 0.8,
  /** A vessel this much inside another vessel needs a decision (not organs around vessels). */
  vesselInside: 0.9,
  /** A mesh this much inside another mesh of the same structure is a copy: needs a decision. */
  copyInside: 0.85,
  /** Voxels along the longest side of a pair's combined bounding box. */
  resolution: 96,
};

const DEFAULT_OUT_ROOT = fileURLToPath(new URL('../out/', import.meta.url));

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
/** `FMA:1234` → `FMA1234` (BodyParts3D's format). */
const toConcept = (id) => id.replace(/^FMA:/, 'FMA');

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** FMA IDs by number (BodyParts3D's own order), then other IDs (ADR 0008) by text. */
const byStructureOrder = (a, b) => {
  const fa = a.startsWith('FMA:');
  const fb = b.startsWith('FMA:');
  if (fa && fb) return Number(a.slice(4)) - Number(b.slice(4));
  return fa ? -1 : fb ? 1 : byText(a, b);
};
/** Sorts FJ1234, FJ1234M, FJ12345 by number, then suffix, so output never depends on order. */
const byElement = (a, b) => {
  const na = Number(/\d+/.exec(a)?.[0] ?? 0);
  const nb = Number(/\d+/.exec(b)?.[0] ?? 0);
  return na - nb || byText(a, b);
};

// ---------------------------------------------------------------------------------------
// Download integrity

/** Reads a `sha256sum`-style file: `<hex>  <file name>` per line. */
export function parseChecksums(text) {
  const sums = new Map();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#')) continue;
    const match = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim());
    if (!match) throw new Error(`Bad checksum line: "${line}"`);
    sums.set(match[2].trim(), match[1].toLowerCase());
  }
  return sums;
}

async function sha256File(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * Checks the downloaded files against the committed checksums, so a changed or damaged
 * download cannot silently change the atlas. Lists every problem at once.
 */
export async function verifyChecksums(rawDir, checksumFile) {
  const expected = parseChecksums(await readFile(checksumFile, 'utf8'));
  if (expected.size === 0) throw new Error(`${checksumFile} lists no files`);
  const problems = [];
  for (const [file, sum] of [...expected].sort(([a], [b]) => byText(a, b))) {
    if (basename(file) !== file) {
      problems.push(`${file}: checksum entries must be plain file names`);
      continue;
    }
    let actual;
    try {
      actual = await sha256File(join(rawDir, file));
    } catch {
      problems.push(`${file}: missing from ${rawDir}`);
      continue;
    }
    if (actual !== sum) problems.push(`${file}: expected sha256 ${sum}, got ${actual}`);
  }
  if (problems.length > 0) {
    throw new Error(
      [
        `The BodyParts3D download does not match ${basename(checksumFile)}:`,
        ...problems.map((p) => `  - ${p}`),
        'Download the files again. If DBCLS published a new release on purpose, update the',
        'checksums and asset-pipeline/sources.md, then review the import report.',
      ].join('\n'),
    );
  }
  return expected;
}

/**
 * Stops if the raw folder holds an archive, OBJ or folder the checksum file does not list,
 * so only the verified download can reach the atlas. Uses stat, which follows symlinks.
 */
export async function checkRawFolder(rawDir, listed) {
  const problems = [];
  for (const file of EXPECTED_TEXT_FILES) {
    if (!listed.has(file)) problems.push(`${file} is not listed in the checksum file`);
  }
  if (![...listed.keys()].some((f) => f.endsWith('.zip'))) {
    problems.push('the checksum file lists no OBJ archive');
  }
  for (const name of (await readdir(rawDir)).sort(byText)) {
    if (listed.has(name)) continue;
    const info = await stat(join(rawDir, name));
    if (info.isDirectory() || /\.(zip|obj)$/i.test(name)) {
      problems.push(`${name} is in ${rawDir} but not in the checksum file`);
    }
  }
  if (problems.length > 0) {
    throw new Error(`Unexpected BodyParts3D download:\n  - ${problems.join('\n  - ')}`);
  }
}

// ---------------------------------------------------------------------------------------
// OBJ

/**
 * Parses a BodyParts3D element OBJ: positions, triangles (polygons are fanned), and the
 * concept ID and English name from the header comments. Throws, naming the file, on a
 * vertex or face it cannot trust.
 */
export function parseObj(text, file = 'OBJ') {
  const positions = [];
  const indices = [];
  let conceptId = null;
  let name = null;
  let lineNumber = 0;
  for (const raw of text.split('\n')) {
    lineNumber++;
    const line = raw.trim();
    if (line.startsWith('v ')) {
      const p = line.split(/\s+/);
      const xyz = [Number(p[1]), Number(p[2]), Number(p[3])];
      if (!xyz.every(Number.isFinite)) {
        throw new Error(`${file}:${lineNumber}: vertex is not three numbers: "${line}"`);
      }
      positions.push(...xyz);
    } else if (line.startsWith('f ')) {
      const vertexCount = positions.length / 3;
      const corners = line
        .split(/\s+/)
        .slice(1)
        .map((token) => {
          const i = /^-?\d+/.test(token) ? Number.parseInt(token, 10) : Number.NaN; // "12", "12/3", "12//4"
          const index = i < 0 ? vertexCount + i : i - 1;
          if (!Number.isInteger(index) || i === 0 || index < 0 || index >= vertexCount) {
            throw new Error(`${file}:${lineNumber}: face refers to a missing vertex: "${line}"`);
          }
          return index;
        });
      if (corners.length < 3) throw new Error(`${file}:${lineNumber}: face has < 3 corners`);
      for (let k = 1; k + 1 < corners.length; k++) {
        indices.push(corners[0], corners[k], corners[k + 1]);
      }
    } else if (line.startsWith('#')) {
      const concept = /^#\s*concept\s*id\s*:\s*(\S*)/i.exec(line);
      if (concept) conceptId = /^FMA\d+$/.test(concept[1]) ? concept[1] : null;
      const named = /english\s*name\s*:\s*(.*)$/i.exec(line);
      if (named) name = named[1].trim() || null;
    }
  }
  return { positions, indices, conceptId, name };
}

/**
 * Unzips the `.obj` entries of one archive. Checks every entry's declared size against the
 * caps before anything is inflated (fflate allocates that size up front).
 */
export function unzipObjs(bytes, archiveName, limits = ZIP_LIMITS, budget = { used: 0 }) {
  const files = unzipSync(bytes, {
    filter: (file) => {
      if (!file.name.endsWith('.obj')) return false;
      if (file.originalSize > limits.maxEntryBytes) {
        throw new Error(
          `${archiveName}: ${file.name} would unpack to ${file.originalSize} bytes; the limit per file is ${limits.maxEntryBytes}`,
        );
      }
      budget.used += file.originalSize;
      if (budget.used > limits.maxTotalBytes) {
        throw new Error(
          `${archiveName}: the OBJ files would unpack to more than ${limits.maxTotalBytes} bytes`,
        );
      }
      return true;
    },
  });
  return Object.entries(files).sort(([a], [b]) => byText(a, b));
}

/**
 * Reads every element OBJ. The IS-A archive holds all PART-OF meshes too (identical files),
 * so only it is read when present; otherwise every archive and extracted folder is read.
 */
export async function readElementObjs(rawDir, limits = ZIP_LIMITS, listed = null) {
  const elements = new Map(); // element file id (e.g. FJ1234) → OBJ text
  const take = (path, bytes) => {
    const id = basename(path, '.obj');
    if (!elements.has(id)) elements.set(id, new TextDecoder().decode(bytes));
  };
  const entries = [];
  for (const name of (await readdir(rawDir)).sort(byText)) {
    if (listed && !listed.has(name)) continue;
    const info = await stat(join(rawDir, name)); // follows symlinks
    entries.push({ name, isFile: () => info.isFile(), isDirectory: () => info.isDirectory() });
  }
  const zips = entries.filter((e) => e.isFile() && e.name.endsWith('.zip'));
  const isA = zips.filter((e) => e.name.startsWith('isa_'));
  const budget = { used: 0 };
  for (const zip of isA.length > 0 ? isA : zips) {
    const files = unzipObjs(await readFile(join(rawDir, zip.name)), zip.name, limits, budget);
    for (const [name, bytes] of files) take(name, bytes);
  }
  if (isA.length > 0) return elements;
  for (const entry of entries.filter((e) => e.isDirectory())) {
    const files = (await readdir(join(rawDir, entry.name), { recursive: true }))
      .map(String)
      .filter((f) => f.endsWith('.obj'))
      .sort(byText);
    for (const file of files) take(file, await readFile(join(rawDir, entry.name, file)));
  }
  return elements;
}

// ---------------------------------------------------------------------------------------
// Trees and owners

/** Breadth-first ancestors (nearest first) in one tree; parents are visited in ID order. */
export function ancestorsIn(id, tree) {
  const seen = new Set([id]);
  const order = [];
  let frontier = [id];
  while (frontier.length > 0) {
    const next = [];
    for (const current of frontier) {
      for (const parent of [...(tree.get(current) ?? [])].sort(byText)) {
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

/** `FJ1234` ↔ `FJ1234M`: BodyParts3D's mirrored copy of a one-sided mesh. */
export const mirrorOf = (element) => (element.endsWith('M') ? element.slice(0, -1) : `${element}M`);
const isSided = (name) => /^(left|right)\b/i.test(name ?? '');

/**
 * Finds the concept of an element file whose header has none (17 files in 4.0, all
 * right-side originals of a mirrored pair). The mirror file's concept wins unless it names a
 * side; otherwise the owner using the fewest elements, preferring the most specific concept
 * (one with no descendant among the tied candidates) over a generic class.
 */
export function resolveOwner(
  element,
  { headerConcept, conceptsOfElement, elementsOfConcept, names, trees },
) {
  const mirror = headerConcept.get(mirrorOf(element));
  if (mirror && !isSided(names.get(mirror)))
    return { concept: mirror, how: `mirror ${mirrorOf(element)}` };

  const candidates = [...(conceptsOfElement.get(element) ?? [])];
  if (candidates.length === 0) return { concept: null, how: 'no owner' };
  const size = (c) => elementsOfConcept.get(c)?.size ?? Infinity;
  const fewest = Math.min(...candidates.map(size));
  const tied = candidates.filter((c) => size(c) === fewest);
  const ancestorsOf = (c) =>
    new Set([...ancestorsIn(c, trees.isA), ...ancestorsIn(c, trees.partOf)]);
  const hasDescendantIn = (c) => tied.some((other) => other !== c && ancestorsOf(other).has(c));
  const hasChildren = (c) =>
    [trees.isA, trees.partOf].some((tree) => [...tree.values()].some((ps) => ps.includes(c)));
  tied.sort(
    (a, b) =>
      Number(hasDescendantIn(a)) - Number(hasDescendantIn(b)) ||
      Number(hasChildren(a)) - Number(hasChildren(b)) ||
      Number(a.slice(3)) - Number(b.slice(3)),
  );
  return { concept: tied[0], how: `owner (${tied.length} tied)` };
}

// ---------------------------------------------------------------------------------------
// Body systems

/**
 * Tissue types (IS-A) that decide the system wherever the structure sits: a hepatic artery
 * is part of the liver in the PART-OF tree but belongs to the cardiovascular system, and the
 * muscles of the tongue, eye and larynx stay in the muscular system. Names are checked
 * against the download so a wrong ID fails loudly.
 */
export const TISSUE_CLASSES = [
  ['FMA5022', 'muscle organ', 'muscular'],
  ['FMA50720', 'artery', 'cardiovascular'],
  ['FMA50723', 'vein', 'cardiovascular'],
  ['FMA3710', 'vascular tree', 'cardiovascular'],
  ['FMA3711', 'segment of artery', 'cardiovascular'],
  ['FMA50722', 'region of vascular tree organ', 'cardiovascular'],
  ['FMA65132', 'nerve', 'nervous'],
];

/**
 * Organs and systems (PART-OF) whose parts all belong to one body system, nearest first:
 * papillary muscles are part of the heart, the taeniae coli part of the colon, the lens's
 * suspensory ligament part of the eyeball. Regional roots (head, trunk, limbs, "eye" with its
 * muscles) are deliberately absent.
 */
export const ORGAN_ROOTS = [
  ['FMA7088', 'heart', 'cardiovascular'],
  ['FMA7165', 'right side of heart', 'cardiovascular'],
  ['FMA7166', 'left side of heart', 'cardiovascular'],
  ['FMA7161', 'cardiovascular system', 'cardiovascular'],
  ['FMA228642', 'vasculature of body', 'cardiovascular'],
  ['FMA12514', 'right eyeball', 'sense-organs'],
  ['FMA12515', 'left eyeball', 'sense-organs'],
  ['FMA59369', 'left lacrimal apparatus', 'sense-organs'],
  ['FMA7158', 'respiratory system', 'respiratory'],
  ['FMA7152', 'alimentary system', 'digestive'],
  ['FMA7157', 'nervous system', 'nervous'],
  ['FMA7159', 'urinary system', 'urinary'],
  ['FMA7160', 'genital system', 'reproductive'],
  ['FMA9668', 'endocrine system', 'endocrine'],
  ['FMA74657', 'integument', 'integumentary'],
  ['FMA72979', 'integumentary system', 'integumentary'],
  ['FMA23881', 'skeletal system', 'skeletal'],
];

/**
 * IS-A classes that stand in for organ membership where the PART-OF tree has no entry: the
 * check ligaments (orbit content) and the laryngeal ligaments have no PART-OF parents in 4.0.
 */
export const CLASS_ROOTS = [
  ['FMA49143', 'check ligament of lateral rectus', 'sense-organs'],
  ['FMA49146', 'check ligament of medial rectus', 'sense-organs'],
  ['FMA55131', 'ligament of larynx', 'respiratory'],
  ['FMA268955', 'region of papillary muscle', 'cardiovascular'],
  ['FMA15041', 'taenia coli', 'digestive'],
];

/**
 * Fallback rules on names, tried on a concept's own name, then on its ancestors nearest
 * first. For each name the first matching rule wins, so order matters: vessels and nerves
 * before muscles (a "nerve to a muscle" is a nerve), muscles before organs (a "muscle of the
 * tongue" is a muscle), and bones last. Patterns match word starts, so "cerebr" also matches
 * "cerebral". Results are drafts for the anatomy expert to check.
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
    /\b(vocal ligament|cricothyroid ligament|thyrohyoid ligament|hyo-epiglottic|thyro-epiglottic|cuneiform cartilage|arytenoid cartilage)/,
  ],
  // Ligaments of the eye, before the generic skeletal "ligament" rule.
  ['sense-organs', /\b(check ligament|suspensory ligament of (the )?(left |right )?lens)/],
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

const rootMap = (roots) => new Map(roots.map(([id, , system]) => [id, system]));
const TISSUE = rootMap(TISSUE_CLASSES);
const ORGANS = rootMap(ORGAN_ROOTS);
const CLASSES = rootMap(CLASS_ROOTS);

/**
 * Finds a concept's body system and the rule that decided it, in this order:
 * 1. tissue type in its IS-A ancestry (vessels, nerves, skeletal muscles),
 * 2. the nearest organ or system root in its PART-OF ancestry,
 * 3. a curated IS-A class (for concepts the PART-OF tree leaves out),
 * 4. name rules on its own name, then its ancestors' names; bone names last, because many
 *    muscles are named after bones ("extensor carpi ulnaris", "tibialis anterior").
 */
export function explainSystem(id, names, trees) {
  const isA = [id, ...ancestorsIn(id, trees.isA)];
  const partOf = [id, ...ancestorsIn(id, trees.partOf)];
  const label = (c) => `${names.get(c) ?? c} (${toStructureId(c)})`;
  for (const c of isA)
    if (TISSUE.has(c)) return { system: TISSUE.get(c), rule: `is a ${label(c)}` };
  for (const c of partOf) {
    if (ORGANS.has(c)) return { system: ORGANS.get(c), rule: `part of ${label(c)}` };
  }
  for (const c of isA)
    if (CLASSES.has(c)) return { system: CLASSES.get(c), rule: `is a ${label(c)}` };

  const both = new Map(trees.isA);
  for (const [child, parents] of trees.partOf)
    both.set(child, [...(both.get(child) ?? []), ...parents]);
  const chain = [id, ...ancestorsIn(id, both)].filter((c) => names.has(c));
  const boneRule = SYSTEM_RULES.at(-1);
  for (const rules of [SYSTEM_RULES.slice(0, -1), [boneRule]]) {
    for (const c of chain) {
      const name = names.get(c).toLowerCase();
      for (const [system, pattern] of rules) {
        if (pattern.test(name)) return { system, rule: `name "${name}"` };
      }
    }
  }
  return { system: null, rule: 'no rule matched' };
}

/** A concept's body system, or null (see explainSystem). */
export const classifySystem = (id, names, trees) => explainSystem(id, names, trees).system;

/** Curated roots whose ID names a different concept in this download (a typo or a new release). */
export function checkCuratedRoots(names) {
  const problems = [];
  for (const [id, name] of [...TISSUE_CLASSES, ...ORGAN_ROOTS, ...CLASS_ROOTS]) {
    const actual = names.get(id);
    if (actual !== undefined && actual.toLowerCase() !== name) {
      problems.push(`${id} should be "${name}" but the download calls it "${actual}"`);
    }
  }
  return problems;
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
 * Regions decided by a structure's own name: the vertebral column (atlas and axis included),
 * spinal cord and the superficial and intermediate back muscles are the back; ribs and
 * sternum the thorax; the shoulder girdle and the scapular vessels the upper limb. The
 * muscle groups are defaults for the anatomy expert to confirm.
 */
export const REGION_NAME_RULES = [
  [
    'back',
    /\b(vertebrae?\b|sacrum|coccyx|intervertebral|spinal cord|central canal of spinal cord)/,
  ],
  ['back', /\b(atlas|axis)\b/],
  ['back', /\b(trapezius|levator scapulae|rhomboid|serratus posterior|latissimus dorsi)/],
  ['thorax', /\b(rib\b|costal cartilage|sternum|manubrium|xiphoid)/],
  ['upper-limb', /\b(sub|supra)?scapula|\bclavicle/],
];

/**
 * Regions decided by an ancestor (exact IS-A or PART-OF names): the muscles behind the
 * vertebral column (postvertebral muscles) are the back from skull to sacrum; the rotator
 * cuff, teres major and every part of the deltoid belong to the shoulder; the pelvic floor and
 * perineum to the pelvis.
 */
export const REGION_ANCESTOR_RULES = [
  ['back', 'postvertebral muscle'],
  ['upper-limb', 'intrinsic muscle of shoulder'],
  ['upper-limb', 'zone of deltoid'],
  ['pelvis', 'muscle of pelvis'],
  ['pelvis', 'perineal muscle'],
];

/**
 * Region and the rule that decided it: from what a structure is (REGION_NAME_RULES,
 * REGION_ANCESTOR_RULES), else from
 * where it sits, as fractions of body height H (feet at 0). Measured on BodyParts3D
 * (H = 1.73 m): clavicle 0.82 H, fifth cervical vertebra 0.86 H, stomach 0.68 H, hip bone
 * 0.54 H, femur 0.39 H, pelvic floor 0.49 to 0.51 H, lowest back muscle 0.61 H; the humerus
 * sits 0.11 H from the midline and the hands 0.15 H.
 */
export function explainRegion({ min, max, center }, height, system, name = '', ancestors = []) {
  const [x, y, z] = center;
  const h = y / height;
  const side = Math.abs(x) / height;
  const depth = z / height; // + is the front of the body
  const n = name.toLowerCase();
  const at = (region, rule) => ({ region, rule });
  const where = `height ${h.toFixed(2)} H, side ${side.toFixed(2)} H`;

  if ((max[1] - min[1]) / height > 0.5) return at('whole-body', 'taller than half the body');
  for (const [region, pattern] of REGION_NAME_RULES) {
    const match = pattern.exec(n);
    if (match) return at(region, `name contains "${match[0]}"`);
  }
  for (const [region, ancestor] of REGION_ANCESTOR_RULES) {
    if (ancestors.includes(ancestor)) return at(region, `is a/part of "${ancestor}"`);
  }
  if (system === 'reproductive') return at('pelvis', 'reproductive system');

  if (side > 0.12 || (side > 0.09 && h > 0.47 && h < 0.84)) return at('upper-limb', where);
  if (h > 0.835) return at('head-neck', where);
  if (h < 0.47) return at('lower-limb', where);
  if (system === 'muscular' && h < 0.56 && side > 0.04) return at('lower-limb', `${where} (hip)`);
  if (system === 'muscular' && h > 0.56 && depth < -0.035 && side < 0.06) {
    return at('back', `${where}, behind the spine`);
  }
  if (system === 'digestive' && h > 0.56 && h < 0.74 && !/esophag/.test(n)) {
    return at('abdomen', `${where} (digestive)`);
  }
  if (h > 0.7) return at('thorax', where);
  if (h > 0.56) return at('abdomen', where);
  return at('pelvis', where);
}

/** A structure's region (see explainRegion). */
export const classifyRegion = (...args) => explainRegion(...args).region;

// ---------------------------------------------------------------------------------------
// Geometry

/**
 * Joins vertices that sit at the same place (within 1 µm) and drops triangles that collapse
 * or repeat an earlier triangle with the same winding, and vertices no triangle uses. Some BodyParts3D meshes repeat
 * vertices along seams; joined meshes get smooth normals and simplify much better, and a
 * repeated triangle would z-fight with itself.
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
  const triangles = new Set();
  let n = 0;
  let duplicates = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = remap[indices[i]];
    const b = remap[indices[i + 1]];
    const c = remap[indices[i + 2]];
    if (a === b || b === c || a === c) continue; // collapsed triangle
    // Same triangle, same winding, whichever corner it starts at.
    const key = a < b && a < c ? `${a},${b},${c}` : b < c ? `${b},${c},${a}` : `${c},${a},${b}`;
    if (triangles.has(key)) {
      duplicates++;
      continue;
    }
    triangles.add(key);
    out[n++] = a;
    out[n++] = b;
    out[n++] = c;
  }
  // Keep only vertices a triangle still uses (in first-use order).
  const used = new Int32Array(merged.length / 3).fill(-1);
  const compact = [];
  const kept = out.slice(0, n);
  for (let i = 0; i < kept.length; i++) {
    const v = kept[i];
    if (used[v] === -1) {
      used[v] = compact.length / 3;
      compact.push(merged[v * 3], merged[v * 3 + 1], merged[v * 3 + 2]);
    }
    kept[i] = used[v];
  }
  return { positions: Float32Array.from(compact), indices: kept, duplicates };
}

/** Area-weighted smooth normals; always unit length, as glTF requires. */
export function computeNormals(positions, indices) {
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
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    if (length === 0) {
      normals[i + 1] = 1; // only zero-area triangles touch it: any unit vector is valid glTF
      continue;
    }
    normals[i] /= length;
    normals[i + 1] /= length;
    normals[i + 2] /= length;
  }
  return normals;
}

/** Hash of the parsed geometry (positions and triangles), ignoring the header. */
export function geometryHash({ positions, indices }) {
  return createHash('sha256')
    .update(new Uint8Array(Float64Array.from(positions).buffer))
    .update(new Uint8Array(Uint32Array.from(indices).buffer))
    .digest('hex');
}

/** Bounding-box overlap: shared box volume / combined box volume. */
export function boxOverlap(a, b) {
  let shared = 1;
  let volumeA = 1;
  let volumeB = 1;
  for (let k = 0; k < 3; k++) {
    shared *= Math.max(0, Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k]));
    volumeA *= a.max[k] - a.min[k];
    volumeB *= b.max[k] - b.min[k];
  }
  const union = volumeA + volumeB - shared;
  return union > 0 ? shared / union : 0;
}

/** Marks the voxels inside a closed mesh (ray parity along z through each column centre). */
function voxelize({ positions, indices }, grid) {
  const { min, step, nx, ny, nz } = grid;
  // A tiny irrational offset keeps column centres off the regular grids some meshes sit on.
  const ox = min[0] + step * (0.5 + 1e-3 * Math.SQRT2);
  const oy = min[1] + step * (0.5 + 1e-3 * Math.SQRT1_2);
  const hits = new Map();
  for (let t = 0; t < indices.length; t += 3) {
    const [ax, ay, az] = [0, 1, 2].map((k) => positions[indices[t] * 3 + k]);
    const [bx, by, bz] = [0, 1, 2].map((k) => positions[indices[t + 1] * 3 + k]);
    const [cx, cy, cz] = [0, 1, 2].map((k) => positions[indices[t + 2] * 3 + k]);
    const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(d) < 1e-12) continue; // seen edge-on from above
    const i0 = Math.max(0, Math.ceil((Math.min(ax, bx, cx) - ox) / step));
    const i1 = Math.min(nx - 1, Math.floor((Math.max(ax, bx, cx) - ox) / step));
    const j0 = Math.max(0, Math.ceil((Math.min(ay, by, cy) - oy) / step));
    const j1 = Math.min(ny - 1, Math.floor((Math.max(ay, by, cy) - oy) / step));
    for (let i = i0; i <= i1; i++) {
      const px = ox + i * step;
      for (let j = j0; j <= j1; j++) {
        const py = oy + j * step;
        const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / d;
        const l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / d;
        const l3 = 1 - l1 - l2;
        if (l1 < 0 || l2 < 0 || l3 < 0) continue;
        const key = i * ny + j;
        if (!hits.has(key)) hits.set(key, []);
        hits.get(key).push(l1 * az + l2 * bz + l3 * cz);
      }
    }
  }
  const inside = new Uint8Array(nx * ny * nz);
  for (const [key, zs] of hits) {
    zs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < zs.length; k += 2) {
      const k0 = Math.max(0, Math.ceil((zs[k] - min[2]) / step - 0.5));
      const k1 = Math.min(nz - 1, Math.floor((zs[k + 1] - min[2]) / step - 0.5));
      for (let z = k0; z <= k1; z++) inside[key * nz + z] = 1;
    }
  }
  return inside;
}

/**
 * How much space two closed meshes share: both are voxelised on one grid over their combined
 * bounding box. `overlap` is shared / combined volume; `aInB` and `bInA` are the shares of
 * each mesh inside the other.
 */
export function volumeOverlap(a, b, resolution = OVERLAP.resolution) {
  const ba = a.bounds ?? boundsOf(a.positions);
  const bb = b.bounds ?? boundsOf(b.positions);
  const min = [0, 1, 2].map((k) => Math.min(ba.min[k], bb.min[k]));
  const max = [0, 1, 2].map((k) => Math.max(ba.max[k], bb.max[k]));
  const step = Math.max(...max.map((m, k) => m - min[k])) / resolution || 1;
  const [nx, ny, nz] = max.map((m, k) => Math.max(1, Math.ceil((m - min[k]) / step)));
  const grid = { min, step, nx, ny, nz };
  const va = voxelize(a, grid);
  const vb = voxelize(b, grid);
  let countA = 0;
  let countB = 0;
  let shared = 0;
  for (let i = 0; i < va.length; i++) {
    countA += va[i];
    countB += vb[i];
    shared += va[i] & vb[i];
  }
  const union = countA + countB - shared;
  const round = (v) => Math.round(v * 1000) / 1000;
  return {
    overlap: union > 0 ? round(shared / union) : 0,
    aInB: countA > 0 ? round(shared / countA) : 0,
    bInA: countB > 0 ? round(shared / countB) : 0,
  };
}

/**
 * Keeps one copy of every mesh that appears twice in a structure: identical geometry, or
 * meshes sharing at least OVERLAP.duplicate of their space (a mirrored "M" copy next to a
 * separately modelled version). Prefers separately modelled files over mirrored pairs, so a
 * structure's left and right halves come from the same modelling series, then the lowest
 * file number.
 */
export function dedupeElements(elements, allElementIds = new Set(elements.map((e) => e.id))) {
  const mirrored = (id) => id.endsWith('M') || allElementIds.has(`${id}M`);
  const ordered = [...elements].sort(
    (a, b) => Number(mirrored(a.id)) - Number(mirrored(b.id)) || byElement(a.id, b.id),
  );
  const kept = [];
  const dropped = [];
  for (const element of ordered) {
    let duplicate = null;
    for (const k of kept) {
      if (k.hash === element.hash) {
        duplicate = { duplicateOf: k.id, kind: 'exact', overlap: 1 };
        break;
      }
      if (boxOverlap(k.bounds, element.bounds) < OVERLAP.candidateBox) continue;
      const { overlap } = volumeOverlap(k, element);
      if (overlap >= OVERLAP.duplicate) {
        duplicate = { duplicateOf: k.id, kind: 'near', overlap };
        break;
      }
    }
    if (duplicate) dropped.push({ element: element.id, ...duplicate });
    else kept.push(element);
  }
  return { kept: kept.sort((a, b) => byElement(a.id, b.id)), dropped };
}

/** Share of the smaller bounding box that lies inside the larger one. */
export function boxInside(a, b) {
  let shared = 1;
  let volumeA = 1;
  let volumeB = 1;
  for (let k = 0; k < 3; k++) {
    shared *= Math.max(0, Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k]));
    volumeA *= a.max[k] - a.min[k];
    volumeB *= b.max[k] - b.min[k];
  }
  const smaller = Math.min(volumeA, volumeB);
  return smaller > 0 ? shared / smaller : 0;
}

/**
 * Pairs of meshes that occupy much of the same space: `shared` pairs belong to different
 * structures and need a decision; `inside` pairs are a vessel lying inside another vessel, or
 * a mesh inside another mesh of the same structure (a partial copy), and need a decision too;
 * `partial` pairs are listed for review. Organs around their own vessels are not checked.
 */
export function findOverlaps(elements, isVessel = () => false) {
  const sorted = [...elements].sort(
    (a, b) => a.bounds.min[0] - b.bounds.min[0] || byElement(a.id, b.id),
  );
  const shared = [];
  const inside = [];
  const partial = [];
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    for (let j = i + 1; j < sorted.length && sorted[j].bounds.min[0] <= a.bounds.max[0]; j++) {
      const b = sorted[j];
      const same = a.concept === b.concept;
      const box = boxOverlap(a.bounds, b.bounds);
      const containable =
        (same || (isVessel(a.concept) && isVessel(b.concept))) &&
        boxInside(a.bounds, b.bounds) >= OVERLAP.candidateInside;
      if (box < OVERLAP.candidateBox && !containable) continue;
      const [first, second] = byElement(a.id, b.id) <= 0 ? [a, b] : [b, a];
      const result = volumeOverlap(first, second);
      const pair = { a: first, b: second, ...result };
      if (!same && result.overlap >= OVERLAP.shared) {
        shared.push(pair);
        continue;
      }
      if (containable) {
        const limit = same ? OVERLAP.copyInside : OVERLAP.vesselInside;
        const [inner, outer, share] =
          result.aInB >= result.bInA ? [first, second, result.aInB] : [second, first, result.bInA];
        if (share >= limit) {
          inside.push({ ...pair, inner, outer, inside: share, kind: same ? 'copy' : 'vessel' });
          continue;
        }
      }
      if (box >= OVERLAP.candidateBox && result.overlap >= OVERLAP.partial) {
        if (result.overlap < OVERLAP.duplicate || !same) partial.push(pair);
      }
    }
  }
  const order = (x, y) => byText(x.a.concept, y.a.concept) || byElement(x.a.id, y.a.id);
  return { shared: shared.sort(order), inside: inside.sort(order), partial: partial.sort(order) };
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

/** Splits a group's structures (top to bottom) into parts of at most maxTriangles each. */
export function splitByTriangles(members, maxTriangles = MAX_TRIANGLES_PER_PART) {
  const parts = [[]];
  let triangles = 0;
  for (const s of members) {
    const count = s.indices.length / 3;
    if (triangles + count > maxTriangles && parts.at(-1).length > 0) {
      parts.push([]);
      triangles = 0;
    }
    parts.at(-1).push(s);
    triangles += count;
  }
  return parts;
}

// ---------------------------------------------------------------------------------------
// Overrides

const SYSTEM_IDS = BodySystemIdSchema.options;
const REGION_IDS = RegionIdSchema.options;
const STRUCTURE_KEYS = [
  'exclude',
  'aliasOf',
  'en',
  'system',
  'region',
  'dropReviewedContent',
  'reason',
];

/**
 * Reads and checks bodyparts3d-overrides.json. Per structure (always with a `reason`):
 * `exclude: true` or `aliasOf: "FMA:<n>"` (no mesh of its own), or expert corrections `en`,
 * `system`, `region` that win over the importer, and `dropReviewedContent: true` to accept
 * that a reviewed entry leaves the content file. Per element file a new `concept` or
 * `exclude: true`. `allowedOverlaps`: pairs of structure IDs or element files the anatomy
 * expert decided may share space.
 */
export function parseOverrides(json) {
  const problems = [];
  const known = new Set(['$comment', 'structures', 'elements', 'allowedOverlaps']);
  for (const key of Object.keys(json)) if (!known.has(key)) problems.push(`unknown key "${key}"`);
  const structures = new Map();
  for (const [id, entry] of Object.entries(json.structures ?? {})) {
    const where = `structures["${id}"]`;
    if (!/^FMA:\d+$/.test(id)) problems.push(`${where}: not an FMA:<number> ID`);
    for (const key of Object.keys(entry)) {
      if (!STRUCTURE_KEYS.includes(key)) problems.push(`${where}: unknown "${key}"`);
    }
    const removes = (entry.exclude === true) + (typeof entry.aliasOf === 'string');
    const edits = ['en', 'system', 'region'].filter((k) => entry[k] !== undefined);
    if (removes > 1) problems.push(`${where}: use "exclude" or "aliasOf", not both`);
    if (removes > 0 && edits.length > 0) {
      problems.push(`${where}: a removed structure cannot also have ${edits.join(', ')}`);
    }
    if (removes === 0 && edits.length === 0 && entry.dropReviewedContent !== true) {
      problems.push(
        `${where}: needs "exclude", "aliasOf", "en", "system", "region" or "dropReviewedContent"`,
      );
    }
    if (entry.exclude !== undefined && entry.exclude !== true)
      problems.push(`${where}: exclude must be true`);
    if (entry.aliasOf !== undefined && !/^FMA:\d+$/.test(entry.aliasOf)) {
      problems.push(`${where}: aliasOf must be an FMA:<number> ID`);
    }
    if (entry.en !== undefined && (typeof entry.en !== 'string' || !entry.en.trim())) {
      problems.push(`${where}: en must be a name`);
    }
    if (entry.system !== undefined && !SYSTEM_IDS.includes(entry.system)) {
      problems.push(`${where}: system must be one of ${SYSTEM_IDS.join(', ')}`);
    }
    if (entry.region !== undefined && !REGION_IDS.includes(entry.region)) {
      problems.push(`${where}: region must be one of ${REGION_IDS.join(', ')}`);
    }
    if (entry.dropReviewedContent !== undefined && entry.dropReviewedContent !== true) {
      problems.push(`${where}: dropReviewedContent must be true`);
    }
    if (typeof entry.reason !== 'string' || !entry.reason.trim())
      problems.push(`${where}: needs a reason`);
    structures.set(id, entry);
  }
  const elements = new Map();
  for (const [element, entry] of Object.entries(json.elements ?? {})) {
    const where = `elements["${element}"]`;
    if (!/^FJ\d+M?$/.test(element)) problems.push(`${where}: not an element file ID`);
    if ((entry.exclude === true) === (typeof entry.concept === 'string')) {
      problems.push(`${where}: needs exactly one of "exclude": true or "concept"`);
    }
    if (entry.concept !== undefined && !/^FMA:\d+$/.test(entry.concept)) {
      problems.push(`${where}: concept must be an FMA:<number> ID`);
    }
    if (typeof entry.reason !== 'string' || !entry.reason.trim())
      problems.push(`${where}: needs a reason`);
    elements.set(element, entry);
  }
  const allowedOverlaps = (json.allowedOverlaps ?? []).map((entry, i) => {
    const ids = entry.ids ?? [];
    const kinds = ids.map((id) =>
      /^FMA:\d+$/.test(id) ? 'structure' : /^FJ\d+M?$/.test(id) ? 'element' : '?',
    );
    if (ids.length !== 2 || kinds.includes('?') || kinds[0] !== kinds[1]) {
      problems.push(`allowedOverlaps[${i}]: ids must be two FMA:<number> IDs or two element files`);
    }
    if (typeof entry.reason !== 'string' || !entry.reason.trim()) {
      problems.push(`allowedOverlaps[${i}]: needs a reason`);
    }
    return { ids: [...ids].sort(byText), reason: entry.reason };
  });
  if (problems.length > 0) {
    throw new Error(`Overrides file is invalid:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  }
  return { structures, elements, allowedOverlaps };
}

/** True when the override removes the structure (exclude or alias). */
const removesStructure = (o) => Boolean(o && (o.exclude || o.aliasOf));

const NO_OVERRIDES = { structures: new Map(), elements: new Map(), allowedOverlaps: [] };

// ---------------------------------------------------------------------------------------
// Content

const sameSource = (a, b) => a.title === b.title && (a.url ?? '') === (b.url ?? '');
const FIELDS = [
  ['en', 'English name', (e) => e.names?.en],
  ['system', 'system', (e) => e.system],
  ['region', 'region', (e) => e.region],
];

/**
 * Merges freshly generated draft entries with the existing content file, so a re-import
 * never loses reviewed work. Per ID it keeps the Latin name, description, review and extra
 * sources. For the English name, system and region:
 * - an override in bodyparts3d-overrides.json wins (`overridden` lists the IDs and fields);
 * - a value a human changed in the content file is kept: it differs from what the last import
 *   generated (`lastGenerated`, from bodyparts3d-last-import.json);
 * - with no record of the last import, an approved entry keeps its values and the
 *   disagreement is reported (`conflict`);
 * - otherwise the new generated value is used.
 * An approved entry whose final English name, system or region changes goes back to draft.
 */
export function mergeContent(
  previous,
  generated,
  { lastGenerated = null, overridden = new Map() } = {},
) {
  const before = new Map((previous?.structures ?? []).map((s) => [s.id, s]));
  const changes = {
    added: [],
    removed: [],
    name: [],
    system: [],
    region: [],
    resetToDraft: [],
    keptEdits: [],
    conflicts: [],
  };
  const ids = new Set();
  const structures = generated.map((g) => {
    ids.add(g.id);
    const old = before.get(g.id);
    if (!old) {
      changes.added.push({ id: g.id, name: g.names.en });
      return g;
    }
    const last = lastGenerated?.[g.id];
    const approved = old.review?.status === 'approved';
    const final = {};
    for (const [field, label, read] of FIELDS) {
      const fresh = field === 'en' ? g.names.en : g[field];
      const kept = read(old);
      final[field] = fresh;
      if ((overridden.get(g.id) ?? []).includes(field) || kept === undefined || kept === fresh)
        continue;
      if (last && kept !== last[field]) {
        final[field] = kept;
        changes.keptEdits.push({ id: g.id, field: label, kept, importer: fresh });
      } else if (!last && approved) {
        final[field] = kept;
        changes.conflicts.push({ id: g.id, field: label, kept, importer: fresh });
      }
    }
    const extraSources = (old.sources ?? []).filter(
      (s) => !g.sources.some((n) => sameSource(n, s)),
    );
    const entry = {
      id: g.id,
      names: old.names?.la ? { en: final.en, la: old.names.la } : { en: final.en },
      system: final.system,
      region: final.region,
      ...(old.description ? { description: old.description } : {}),
      sources: [...g.sources, ...extraSources],
      review: old.review ?? g.review,
    };
    const what = [];
    if (old.names?.en !== final.en) {
      changes.name.push({ id: g.id, from: old.names?.en, to: final.en });
      what.push('English name');
    }
    if (old.system !== final.system) {
      changes.system.push({ id: g.id, name: final.en, from: old.system, to: final.system });
      what.push('system');
    }
    if (old.region !== final.region) {
      changes.region.push({ id: g.id, name: final.en, from: old.region, to: final.region });
      what.push('region');
    }
    if (what.length > 0 && approved) {
      entry.review = { status: 'draft' };
      changes.resetToDraft.push({ id: g.id, name: final.en, changed: what.join(' and ') });
    }
    return entry;
  });
  for (const [id, old] of before) {
    if (ids.has(id)) continue;
    const reviewed = Boolean(old.names?.la || old.description || old.review?.status === 'approved');
    changes.removed.push({ id, name: old.names?.en, reviewed });
  }
  return { content: { structures }, changes };
}

/** True when a re-import changed anything a reviewer should look at. */
export const hasContentChanges = (changes) =>
  Object.values(changes).some((list) => list.length > 0);

/** Markdown list of what a re-import changed in the content file, for a human to check. */
export function formatContentChanges(changes, rules = {}) {
  const { systemRules = new Map(), regionRules = new Map(), removedWhy = new Map() } = rules;
  const rows = (list, row) => (list.length === 0 ? ['None.'] : list.map(row));
  return [
    '# BodyParts3D: changes made by the last import that changed content',
    '',
    'Generated by `pnpm assets:bodyparts3d` by comparing the new content with the previous',
    '`content/structures/bodyparts3d.json`. An import that changes nothing leaves this file as it is.',
    'Systems and regions are drafts: the anatomy expert should sanity-check every line. The rule',
    'that decided every structure is in `bodyparts3d-decided-by.md`.',
    '',
    `## Approved entries reset to draft (${changes.resetToDraft.length})`,
    '',
    ...rows(changes.resetToDraft, (c) => `- ${c.id} ${c.name}: ${c.changed} changed`),
    '',
    `## Human edits kept (${changes.keptEdits.length})`,
    '',
    'Values a person changed in the content file. Consider moving them to the overrides file.',
    '',
    ...rows(
      changes.keptEdits,
      (c) => `- ${c.id} ${c.field}: kept "${c.kept}" (importer: "${c.importer}")`,
    ),
    '',
    `## Approved values kept without a record of the last import (${changes.conflicts.length})`,
    '',
    ...rows(
      changes.conflicts,
      (c) => `- ${c.id} ${c.field}: kept "${c.kept}" (importer: "${c.importer}")`,
    ),
    '',
    `## System changes (${changes.system.length})`,
    '',
    ...rows(
      changes.system,
      (c) =>
        `- ${c.id} ${c.name}: ${c.from} → **${c.to}** (${systemRules.get(c.id) ?? 'rule unknown'})`,
    ),
    '',
    `## Region changes (${changes.region.length})`,
    '',
    ...rows(
      changes.region,
      (c) =>
        `- ${c.id} ${c.name}: ${c.from} → **${c.to}** (${regionRules.get(c.id) ?? 'rule unknown'})`,
    ),
    '',
    `## English name changes (${changes.name.length})`,
    '',
    ...rows(changes.name, (c) => `- ${c.id}: "${c.from}" → "${c.to}"`),
    '',
    `## Structures removed (${changes.removed.length})`,
    '',
    'Entries marked "reviewed" had a Latin name, a description or an approval; the import only',
    'removes them when the overrides file says `dropReviewedContent`.',
    '',
    ...rows(
      changes.removed,
      (c) =>
        `- ${c.id} ${c.name}${c.reviewed ? ' (reviewed)' : ''}: ${removedWhy.get(c.id) ?? 'no mesh in this download'}`,
    ),
    '',
    `## Structures added (${changes.added.length})`,
    '',
    ...rows(changes.added, (c) => `- ${c.id} ${c.name}`),
    '',
  ].join('\n');
}

/** Markdown list of the rule that decided each structure's system and region. */
export function formatDecidedBy(structures) {
  return [
    "# BodyParts3D: what decided each structure's system and region",
    '',
    'Generated by `pnpm assets:bodyparts3d` on every import. Drafts for the anatomy expert. To',
    'correct one structure use `en`, `system` or `region` in `bodyparts3d-overrides.json`; to fix',
    'a group, change the rules in `scripts/import-bodyparts3d.mjs` (with a test).',
    '',
    ...structures.map(
      (s) =>
        `- ${s.id} ${s.name}: **${s.system}** (${s.systemRule}); **${s.region}** (${s.regionRule})`,
    ),
    '',
  ].join('\n');
}

// ---------------------------------------------------------------------------------------
// Report

/** A Markdown table with aligned columns, as Prettier writes it (so format checks pass). */
const table = (header, rows) => {
  if (rows.length === 0) return ['None.'];
  const cells = [header, ...rows].map((r) => r.map((c) => String(c).replaceAll('|', '\\|')));
  const widths = header.map((_, i) => Math.max(3, ...cells.map((r) => r[i].length)));
  const line = (r) => `| ${r.map((c, i) => c.padEnd(widths[i])).join(' | ')} |`;
  return [line(cells[0]), line(widths.map((w) => '-'.repeat(w))), ...cells.slice(1).map(line)];
};

/** Markdown report of every duplicate, shared or contained mesh, fallback owner and overlap. */
export function formatReport(result) {
  const name = (concept) => {
    const label = result.names.get(concept) ?? concept;
    return `${label.charAt(0).toUpperCase()}${label.slice(1)} (${toStructureId(concept)})`;
  };
  const pct = (v) => `${Math.round(v * 100)}%`;
  const { structures: so, elements: eo, allowedOverlaps } = result.overrides;
  const decisionOf = (pair) => {
    for (const e of [pair.a, pair.b]) {
      const o = eo.get(e.id);
      if (o?.exclude) return [`removed file ${e.id} of ${name(e.concept)}`, o.reason];
    }
    for (const concept of [pair.a.concept, pair.b.concept]) {
      const o = so.get(toStructureId(concept));
      if (o?.exclude) return [`removed ${name(concept)}`, o.reason];
      if (o?.aliasOf) return [`${name(concept)} → alias of ${o.aliasOf}`, o.reason];
    }
    const ids = [
      [toStructureId(pair.a.concept), toStructureId(pair.b.concept)].sort(byText).join(),
      [pair.a.id, pair.b.id].sort(byText).join(),
    ];
    const allowed = allowedOverlaps.find((o) => ids.includes(o.ids.join()));
    return ['both kept (allowed overlap)', allowed?.reason ?? ''];
  };
  const { dedupe, overlaps, owners, duplicateTriangles } = result;
  const exact = dedupe.filter((d) => d.kind === 'exact');
  const near = dedupe.filter((d) => d.kind === 'near');
  const decisions = [...overlaps.shared, ...overlaps.inside];
  const reasons = (pairs) =>
    pairs.length === 0
      ? []
      : [
          'Reasons (from the overrides file):',
          '',
          ...pairs.map((p) => `- ${decisionOf(p)[0]}: ${decisionOf(p)[1] || 'allowed overlap'}`),
          '',
        ];
  const covered = new Set(
    decisions.flatMap((p) => [
      toStructureId(p.a.concept),
      toStructureId(p.b.concept),
      p.a.id,
      p.b.id,
    ]),
  );
  return [
    '# BodyParts3D 4.0: duplicate and overlapping meshes',
    '',
    'Generated by `pnpm assets:bodyparts3d` (`asset-pipeline/scripts/import-bodyparts3d.mjs`).',
    'Do not edit by hand: change `asset-pipeline/bodyparts3d-overrides.json` and run the import again.',
    '',
    'Overlap = shared volume / combined volume of the two meshes, measured on voxels',
    `(${OVERLAP.resolution} along the longest side of the pair). "Inside" = share of one mesh's volume inside the other.`,
    `Same structure: ${pct(OVERLAP.duplicate)} overlap or more is a duplicate and one copy is removed; a mesh`,
    `${pct(OVERLAP.copyInside)} or more inside another mesh of the same structure is a partial copy and needs a`,
    `decision. Different structures: ${pct(OVERLAP.shared)} overlap or more, or a vessel ${pct(OVERLAP.vesselInside)} or more`,
    'inside another vessel, needs a decision in the overrides file (the import stops without one).',
    'Organs around their own vessels are not checked.',
    '',
    '## Summary',
    '',
    `- ${result.elementCount} element meshes read; ${result.structureCount} structures written.`,
    `- ${exact.length} exact and ${near.length} near-duplicate meshes removed inside a structure.`,
    `- ${duplicateTriangles} repeated triangles removed while joining vertices.`,
    `- ${overlaps.shared.length} meshes shared by two structures and ${overlaps.inside.length} meshes lying inside another,`,
    '  all decided in the overrides file; every decision waits for the anatomy expert.',
    `- ${owners.length} element files without a concept in their header.`,
    `- ${overlaps.partial.length} partial overlaps listed for review (nothing changed).`,
    '',
    '## 1. One mesh, two structures (anatomy expert must confirm)',
    '',
    'Defaults picked by the asset pipeline so only one tappable structure remains per mesh.',
    'An alias keeps no mesh and no content entry of its own. Its ID is only recorded under',
    '`aliases` in `content/structures/bodyparts3d.atlas.json`: the app does not use it yet, so',
    'the alias name (for example "celiac trunk") is not searchable and links to the alias ID do',
    'not resolve. Follow-up for the Frontend Engineer: use the aliases as search synonyms.',
    '',
    ...table(
      ['Mesh A', 'Mesh B', 'Overlap', 'Decision'],
      overlaps.shared.map((p) => [
        `${p.a.id} ${name(p.a.concept)}`,
        `${p.b.id} ${name(p.b.concept)}`,
        pct(p.overlap),
        decisionOf(p)[0],
      ]),
    ),
    '',
    ...reasons(overlaps.shared),
    '## 2. A mesh inside another mesh (anatomy expert must confirm)',
    '',
    ...table(
      ['Inner mesh', 'Outer mesh', 'Inside', 'Kind', 'Decision'],
      overlaps.inside.map((p) => [
        `${p.inner.id} ${name(p.inner.concept)}`,
        `${p.outer.id} ${name(p.outer.concept)}`,
        pct(p.inside),
        p.kind === 'copy' ? 'copy in same structure' : 'vessel in vessel',
        decisionOf(p)[0],
      ]),
    ),
    '',
    ...reasons(overlaps.inside),
    '## 3. The same mesh twice in one structure (removed automatically)',
    '',
    'Kept: separately modelled files before mirrored pairs (FJxxxx/FJxxxxM), then the lowest number.',
    '',
    ...table(
      ['Structure', 'Kept', 'Removed', 'Kind', 'Overlap'],
      dedupe.map((d) => [name(d.concept), d.duplicateOf, d.element, d.kind, pct(d.overlap)]),
    ),
    '',
    '## 4. Element files without a concept in their header',
    '',
    'Earlier imports gave such a file to the first of its owners with the fewest files, which',
    'could be a generic class: FJ1450 became a structure "Perineal muscle" (FMA:9623). Now the',
    'mirror file decides, else the most specific owner; the other owners are not used.',
    '',
    ...table(
      ['File', 'Structure', 'Taken from', 'Other owners (not used)'],
      owners.map((o) => [
        o.element,
        o.concept ? name(o.concept) : 'none',
        o.how,
        o.others.map(name).join(', ') || '-',
      ]),
    ),
    '',
    '## 5. Partial overlaps (kept; for the anatomy expert or an artist to check)',
    '',
    ...table(
      ['Mesh A', 'Mesh B', 'Overlap', 'A inside B', 'B inside A'],
      overlaps.partial.map((p) => [
        `${p.a.id} ${name(p.a.concept)}`,
        `${p.b.id} ${name(p.b.concept)}`,
        pct(p.overlap),
        pct(p.aInB),
        pct(p.bInA),
      ]),
    ),
    '',
    '## 6. Other overrides applied',
    '',
    ...table(
      ['Override', 'Decision', 'Reason'],
      [
        ...[...so]
          .filter(([id]) => !covered.has(id))
          .map(([id, o]) => [
            id,
            o.exclude
              ? 'excluded'
              : o.aliasOf
                ? `alias of ${o.aliasOf}`
                : ['en', 'system', 'region']
                    .filter((k) => o[k] !== undefined)
                    .map((k) => `${k}: ${o[k]}`)
                    .concat(o.dropReviewedContent ? ['drop reviewed content'] : [])
                    .join('; '),
            o.reason,
          ]),
        ...[...eo]
          .filter(([element]) => !covered.has(element))
          .map(([element, o]) => [
            element,
            o.exclude ? 'excluded' : `moved to ${o.concept}`,
            o.reason,
          ]),
      ],
    ),
    '',
  ].join('\n');
}

// ---------------------------------------------------------------------------------------
// Main

export { assertInside };

export async function importBodyParts3D({
  rawDir,
  glbDir,
  contentFile,
  outRoot = DEFAULT_OUT_ROOT,
  overridesFile = null,
  checksumFile = null,
  reportFile = null,
  lastImportFile = null,
  zipLimits = ZIP_LIMITS,
  extras = null,
  log = console.log,
}) {
  assertInside(glbDir, outRoot);
  let listed = null;
  if (checksumFile) {
    listed = await verifyChecksums(rawDir, checksumFile);
    await checkRawFolder(rawDir, listed);
    log(`Checked ${listed.size} downloaded files`);
  }

  const missing = [];
  const text = {};
  for (const file of EXPECTED_TEXT_FILES) {
    try {
      text[file] = await readFile(join(rawDir, file), 'utf8');
    } catch {
      missing.push(file);
    }
  }
  if (missing.length > 0) {
    throw new Error(`Missing BodyParts3D text files in ${rawDir}:\n  - ${missing.join('\n  - ')}`);
  }
  const overrides = overridesFile
    ? parseOverrides(JSON.parse(await readFile(overridesFile, 'utf8')))
    : NO_OVERRIDES;

  // Names and trees.
  const names = new Map();
  for (const file of ['isa_parts_list_e.txt', 'partof_parts_list_e.txt']) {
    for (const [concept, , en] of readTable(text[file]))
      if (en && !names.has(concept)) names.set(concept, en);
  }
  const trees = { isA: new Map(), partOf: new Map() };
  for (const [key, file] of [
    ['isA', 'isa_inclusion_relation_list.txt'],
    ['partOf', 'partof_inclusion_relation_list.txt'],
  ]) {
    for (const [parent, parentName, child, childName] of readTable(text[file])) {
      if (!/^FMA\d+$/.test(child ?? '')) continue;
      if (parentName && !names.has(parent)) names.set(parent, parentName);
      if (childName && !names.has(child)) names.set(child, childName);
      trees[key].set(child, [...(trees[key].get(child) ?? []), parent]);
    }
  }
  const rootProblems = checkCuratedRoots(names);
  if (rootProblems.length > 0)
    throw new Error(`Curated system roots:\n  ${rootProblems.join('\n  ')}`);

  const elementsOfConcept = new Map();
  const conceptsOfElement = new Map();
  for (const file of ['isa_element_parts.txt', 'partof_element_parts.txt']) {
    for (const [concept, name, element] of readTable(text[file])) {
      if (!element) continue;
      if (name && !names.has(concept)) names.set(concept, name);
      elementsOfConcept.set(concept, new Set([...(elementsOfConcept.get(concept) ?? []), element]));
      conceptsOfElement.set(element, new Set([...(conceptsOfElement.get(element) ?? []), concept]));
    }
  }

  // 1. Read element meshes and find each one's concept.
  const objs = await readElementObjs(rawDir, zipLimits, listed);
  if (objs.size === 0) throw new Error(`No OBJ files found in ${rawDir}`);
  log(`Read ${objs.size} element meshes`);
  const parsed = new Map();
  const headerConcept = new Map();
  const headerName = new Map(); // concept → name as cased in the OBJ header ("segment VIII")
  for (const [element, objText] of [...objs].sort(([a], [b]) => byElement(a, b))) {
    const obj = parseObj(objText, `${element}.obj`);
    parsed.set(element, obj);
    if (obj.conceptId) {
      headerConcept.set(element, obj.conceptId);
      if (obj.name && !headerName.has(obj.conceptId)) headerName.set(obj.conceptId, obj.name);
    }
  }
  for (const [element] of overrides.elements) {
    if (!parsed.has(element))
      throw new Error(`Overrides: element ${element} is not in the download`);
  }
  const owners = [];
  const elements = [];
  for (const [element, obj] of parsed) {
    const override = overrides.elements.get(element);
    let concept = obj.conceptId;
    if (override?.concept) {
      concept = toConcept(override.concept);
    } else if (!concept) {
      const owner = resolveOwner(element, {
        headerConcept,
        conceptsOfElement,
        elementsOfConcept,
        names,
        trees,
      });
      const candidates = [...(conceptsOfElement.get(element) ?? [])];
      const fewest = Math.min(...candidates.map((c) => elementsOfConcept.get(c)?.size ?? Infinity));
      const others = candidates
        .filter((c) => c !== owner.concept && elementsOfConcept.get(c)?.size === fewest)
        .sort(byText);
      owners.push({ element, ...owner, others });
      concept = owner.concept;
      if (!concept) continue;
    }
    elements.push({
      id: element,
      concept,
      excluded: Boolean(override?.exclude),
      positions: obj.positions,
      indices: obj.indices,
      bounds: boundsOf(obj.positions),
      hash: geometryHash(obj),
    });
  }
  parsed.clear();

  // 2. Duplicates inside a structure, then meshes shared between or inside structures.
  //    Elements excluded by the overrides file take part, so the report shows the decision.
  const allIds = new Set(objs.keys());
  objs.clear();
  const byConcept = new Map();
  for (const e of elements) byConcept.set(e.concept, [...(byConcept.get(e.concept) ?? []), e]);
  const dedupe = [];
  for (const [concept, list] of [...byConcept].sort(([a], [b]) => byText(a, b))) {
    if (list.length < 2) continue;
    const { kept, dropped } = dedupeElements(list, allIds);
    byConcept.set(concept, kept);
    for (const d of dropped) dedupe.push({ concept, ...d });
  }
  const vessels = new Map();
  const isVessel = (concept) => {
    if (!vessels.has(concept)) {
      const isA = [concept, ...ancestorsIn(concept, trees.isA)];
      vessels.set(
        concept,
        isA.some((c) => TISSUE.get(c) === 'cardiovascular'),
      );
    }
    return vessels.get(concept);
  };
  const overlaps = findOverlaps([...byConcept.values()].flat(), isVessel);

  // 3. Overrides: which structures and element files stay.
  const displayNames = new Map([...names, ...headerName]);
  const name = (concept) => `${displayNames.get(concept) ?? concept} (${toStructureId(concept)})`;
  const concepts = new Set(byConcept.keys());
  const problems = [];
  const aliases = {};
  const aliasNames = {};
  const casedName = (concept) => {
    const display = displayNames.get(concept) ?? concept;
    return display.charAt(0).toUpperCase() + display.slice(1);
  };
  for (const [id, o] of overrides.structures) {
    const onlyDrop = !removesStructure(o) && !o.en && !o.system && !o.region;
    if (!onlyDrop && !concepts.has(toConcept(id))) {
      problems.push(`${id} is not a structure in this download`);
    }
    if (o.aliasOf) {
      if (
        !concepts.has(toConcept(o.aliasOf)) ||
        removesStructure(overrides.structures.get(o.aliasOf))
      ) {
        problems.push(`${id}: aliasOf ${o.aliasOf} must be a structure that stays`);
      }
      aliases[id] = o.aliasOf;
      aliasNames[id] = o.en ?? casedName(toConcept(id));
    }
  }
  for (const { ids } of overrides.allowedOverlaps) {
    for (const id of ids) {
      const known = id.startsWith('FMA:') ? concepts.has(toConcept(id)) : allIds.has(id);
      if (!known) problems.push(`allowedOverlaps: ${id} unknown`);
    }
  }
  const removed = (concept) => removesStructure(overrides.structures.get(toStructureId(concept)));
  const allowed = (p) =>
    overrides.allowedOverlaps.some(({ ids }) =>
      [
        [toStructureId(p.a.concept), toStructureId(p.b.concept)],
        [p.a.id, p.b.id],
      ].some((pair) => ids.join() === pair.sort(byText).join()),
    );
  const decided = (p) =>
    p.a.excluded || p.b.excluded || removed(p.a.concept) || removed(p.b.concept) || allowed(p);
  const pct = (v) => `${Math.round(v * 100)}%`;
  for (const p of overlaps.shared) {
    if (decided(p)) continue;
    problems.push(
      `${p.a.id} ${name(p.a.concept)} and ${p.b.id} ${name(p.b.concept)} share ${pct(p.overlap)} of their space: ` +
        'exclude or alias one in the overrides file, or list the pair under allowedOverlaps',
    );
  }
  for (const p of overlaps.inside) {
    if (decided(p)) continue;
    problems.push(
      `${p.inner.id} ${name(p.inner.concept)} lies ${pct(p.inside)} inside ${p.outer.id} ${name(p.outer.concept)}: ` +
        'exclude one element file or structure in the overrides file, or list the pair under allowedOverlaps',
    );
  }
  if (problems.length > 0) {
    throw new Error(`Overrides do not match the download:\n  - ${problems.join('\n  - ')}`);
  }
  for (const [id, o] of overrides.structures)
    if (removesStructure(o)) byConcept.delete(toConcept(id));
  for (const [concept, list] of byConcept) {
    const kept = list.filter((e) => !e.excluded);
    if (kept.length > 0) byConcept.set(concept, kept);
    else byConcept.delete(concept);
  }

  // 4. One mesh per structure, and its system.
  const structures = [];
  const unclassified = [];
  for (const [concept, list] of [...byConcept].sort(([a], [b]) => byText(a, b))) {
    const display = displayNames.get(concept) ?? concept;
    let { system, rule } = explainSystem(concept, displayNames, trees);
    const override = overrides.structures.get(toStructureId(concept));
    if (override?.system) [system, rule] = [override.system, `override: ${override.reason}`];
    if (!system) {
      unclassified.push(`${toStructureId(concept)} ${display}`);
      continue;
    }
    const positions = [];
    const indices = [];
    for (const e of list) {
      const offset = positions.length / 3;
      for (const p of e.positions) positions.push(p);
      for (const i of e.indices) indices.push(i + offset);
    }
    structures.push({
      concept,
      id: toStructureId(concept),
      name: override?.en ?? display.charAt(0).toUpperCase() + display.slice(1),
      system,
      systemRule: rule,
      elements: list.map((e) => e.id),
      positions,
      indices,
    });
  }
  if (unclassified.length > 0) {
    throw new Error(
      `${unclassified.length} structures have no body system; add a rule or root:\n  - ${unclassified.join('\n  - ')}`,
    );
  }

  // 5. Orientation: rotate, scale mm → m, centre, feet at y = 0.
  for (const s of structures) s.bounds = boundsOf(s.positions);
  const orientation = detectOrientation(structures);
  const all = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  let duplicateTriangles = 0;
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
    const welded = mergeVertices(out, s.indices);
    duplicateTriangles += welded.duplicates;
    s.positions = welded.positions;
    s.indices = welded.indices;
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

  // 6. Regions.
  for (const s of structures) {
    const ancestors = [
      ...ancestorsIn(s.concept, trees.isA),
      ...ancestorsIn(s.concept, trees.partOf),
    ]
      .map((c) => names.get(c)?.toLowerCase())
      .filter(Boolean);
    const { region, rule } = explainRegion(s.bounds, height, s.system, s.name, ancestors);
    const override = overrides.structures.get(s.id);
    [s.region, s.regionRule] = override?.region
      ? [override.region, `override: ${override.reason}`]
      : [region, rule];
  }

  // 6b. Extra structures from another source, placed in this body by the caller (the fitted
  //     Human Reference Atlas male organs, hra-male-organs.mjs). They get regions by the same
  //     rules and their own group files, so BodyParts3D's own files do not change.
  const added = extras ? await extras({ structures, height, log }) : [];
  const knownIds = new Set([...structures.map((s) => s.id), ...Object.keys(aliases)]);
  const extraProblems = [];
  for (const x of added) {
    if (!StructureIdSchema.safeParse(x.id).success)
      extraProblems.push(`${x.id}: not a structure ID`);
    if (knownIds.has(x.id)) extraProblems.push(`${x.id}: already a BodyParts3D structure or alias`);
    if (!BodySystemIdSchema.safeParse(x.system).success) {
      extraProblems.push(`${x.id}: unknown system ${x.system}`);
    }
    knownIds.add(x.id);
    x.bounds = boundsOf(x.positions);
    const { region, rule } = explainRegion(x.bounds, height, x.system, x.name, []);
    [x.region, x.regionRule] = [region, rule];
    x.extra = true;
  }
  if (extraProblems.length > 0) {
    throw new Error(`Extra structures:\n  - ${extraProblems.join('\n  - ')}`);
  }
  const everything = [...structures, ...added];

  // 7. Content: merge with reviewed work; the merged system and region decide the chunk.
  const generated = everything
    .map((s) => ({
      id: s.id,
      names: { en: s.name },
      system: s.system,
      region: s.region,
      sources: s.sources ?? [SOURCE],
      review: { status: 'draft' },
    }))
    .sort((a, b) => byStructureOrder(a.id, b.id));
  const readJsonIfPresent = async (file) => {
    if (!file) return null;
    try {
      return JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw new Error(`${file} is not valid JSON: ${error.message}`, { cause: error });
    }
  };
  const previous = await readJsonIfPresent(contentFile);
  const lastImport = await readJsonIfPresent(lastImportFile);
  const overridden = new Map(
    [...overrides.structures]
      .map(([id, o]) => [id, ['en', 'system', 'region'].filter((f) => o[f] !== undefined)])
      .filter(([, fields]) => fields.length > 0),
  );
  const merged = mergeContent(previous, generated, {
    lastGenerated: lastImport?.structures ?? null,
    overridden,
  });
  const removedWhy = new Map();
  for (const r of merged.changes.removed) {
    const o = overrides.structures.get(r.id);
    const fallback = owners.find((w) => w.others.includes(toConcept(r.id)));
    removedWhy.set(
      r.id,
      o?.exclude
        ? `excluded in the overrides file: ${o.reason}`
        : o?.aliasOf
          ? `alias of ${o.aliasOf} (overrides file): ${o.reason}`
          : fallback
            ? `was only the fallback owner of ${fallback.element}, which now takes ${name(fallback.concept)} (${fallback.how})`
            : 'no mesh in this download',
    );
  }
  const lost = merged.changes.removed.filter(
    (r) => r.reviewed && overrides.structures.get(r.id)?.dropReviewedContent !== true,
  );
  if (lost.length > 0) {
    throw new Error(
      [
        'The import would drop reviewed content (Latin name, description or approval):',
        ...lost.map((r) => `  - ${r.id} ${r.name}: ${removedWhy.get(r.id)}`),
        'Move the reviewed text to the structure that stays, then add "dropReviewedContent": true',
        '(with a reason) for these IDs in bodyparts3d-overrides.json.',
      ].join('\n'),
    );
  }
  const finalById = new Map(merged.content.structures.map((e) => [e.id, e]));
  for (const s of everything) {
    const e = finalById.get(s.id);
    if (e.system !== s.system) s.systemRule = `kept from the content file (importer: ${s.system})`;
    if (e.region !== s.region) s.regionRule = `kept from the content file (importer: ${s.region})`;
    s.system = e.system;
    s.region = e.region;
  }

  // 8. Groups, split by triangle count, spatially ordered (top to bottom).
  await rm(glbDir, { recursive: true, force: true, maxRetries: 3 });
  await mkdir(glbDir, { recursive: true });
  const groups = new Map();
  for (const s of structures) {
    const key = `${s.system}__${s.region}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const io = await createIO();
  const summary = [];
  const partsOf = new Map();
  const writeGroup = async (file, part) => {
    await io.write(join(glbDir, file), writeGroupDocument(part));
    summary.push({
      file,
      structures: part.length,
      triangles: part.reduce((sum, s) => sum + s.indices.length / 3, 0),
    });
  };
  for (const [key, members] of [...groups].sort(([a], [b]) => byText(a, b))) {
    members.sort((a, b) => b.bounds.center[1] - a.bounds.center[1] || byText(a.id, b.id));
    const parts = splitByTriangles(members);
    partsOf.set(key, parts.length);
    for (const [index, part] of parts.entries()) {
      await writeGroup(parts.length === 1 ? `${key}.glb` : `${key}__${index + 1}.glb`, part);
    }
  }
  // Extras: their own files after BodyParts3D's parts of the same group (key__<n+1>.glb).
  const extraGroups = new Map();
  for (const s of added) {
    const key = `${s.system}__${s.region}`;
    extraGroups.set(key, [...(extraGroups.get(key) ?? []), s]);
  }
  for (const [key, members] of [...extraGroups].sort(([a], [b]) => byText(a, b))) {
    members.sort((a, b) => b.bounds.center[1] - a.bounds.center[1] || byText(a.id, b.id));
    const before = partsOf.get(key) ?? 0;
    const parts = splitByTriangles(members);
    for (const [index, part] of parts.entries()) {
      const n = before + index + 1;
      await writeGroup(
        before === 0 && parts.length === 1 ? `${key}.glb` : `${key}__${n}.glb`,
        part,
      );
    }
  }

  await writeFile(contentFile, `${JSON.stringify(merged.content, null, 2)}\n`);
  if (lastImportFile) {
    const record = {
      $comment:
        'Generated by pnpm assets:bodyparts3d: what the last import generated per structure, so the next import can tell a human edit in the content file from an importer change. Do not edit.',
      structures: Object.fromEntries(
        generated.map((g) => [g.id, { en: g.names.en, system: g.system, region: g.region }]),
      ),
    };
    await writeFile(lastImportFile, `${JSON.stringify(record, null, 2)}\n`);
  }

  const sortedStructures = [...everything].sort((a, b) => byStructureOrder(a.id, b.id));
  const result = {
    structures: structures.length,
    groups: summary,
    height,
    aliases,
    aliasNames,
    contentChanges: merged.changes,
    extras: added.map((x) => ({ id: x.id, name: x.name, system: x.system, region: x.region })),
    systemRules: new Map(everything.map((s) => [s.id, s.systemRule])),
    regionRules: new Map(everything.map((s) => [s.id, s.regionRule])),
    removedWhy,
    decidedBy: formatDecidedBy(sortedStructures),
    report: {
      names: displayNames,
      elementCount: allIds.size,
      structureCount: structures.length,
      dedupe,
      overlaps,
      owners,
      duplicateTriangles,
      overrides,
    },
  };
  if (reportFile) {
    await mkdir(dirname(reportFile), { recursive: true });
    await writeFile(reportFile, formatReport(result.report));
  }
  return result;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [rawDir, glbDir, contentFile] = process.argv.slice(2);
  if (!rawDir || !glbDir || !contentFile) {
    console.error('Usage: node scripts/import-bodyparts3d.mjs <rawDir> <glbDir> <contentFile>');
    process.exit(1);
  }
  try {
    const result = await importBodyParts3D({ rawDir, glbDir, contentFile });
    console.table(result.groups);
    console.log(`${result.structures} structures written`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
