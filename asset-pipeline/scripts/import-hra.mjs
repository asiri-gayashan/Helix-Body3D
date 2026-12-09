// Imports the Human Reference Atlas (HRA, HuBMAP, CC BY 4.0) united female body into the
// inputs build-chunks.mjs expects. The female body is its own model set: it is never mixed
// with the BodyParts3D male.
//
// Input:  asset-pipeline/raw/hra/ (the files listed in hra-female.sha256, and nothing else):
//         - united-female-v1.10/3d-vh-f-united.glb (one GLB, 956 mesh nodes, metres, Y-up,
//           +Z front, +X body's left: the same axes as our output)
//         - united-female-v1.10/crosswalk.csv (node name → UBERON or FMA ID and label)
//         - united-female-v1.10/metadata.yaml (licence and DOI, checked)
//         - asct-b-3d-models-crosswalk-v1.10/asct-b-3d-models-crosswalk.csv (organ and node type)
//         - asct-b-3d-models-crosswalk-v1.10/metadata.yaml (licence and DOI, checked)
//         plus hra-female-overrides.json (human decisions).
// Output: - <glbDir>/<system>__<region>[__<part>].glb, one mesh node per structure, named and
//           tagged with its structure ID
//         - <contentFile>: draft names for every structure, merged with reviewed work
//         - a result object the driver (hra-female.mjs) turns into reports/hra-female.md
//
// What it does, without Blender:
//   1. checks every listed file's SHA-256 and reads only those bytes; checks both licences
//   2. reads the GLB, bakes each mesh node's world transform into its vertices (three mesh
//      nodes carry one in v1.10), joins duplicate vertices and drops repeated triangles
//   3. checks the axes from the data (left/right, front/back, up) and the brain (faces front,
//      upright, its left/right as recorded), then translates only: feet of the skin to y = 0,
//      skin centred in X and Z
//   4. gives each node a structure ID (ADR 0008), over every node so exclusions never change
//      another ID: a decision in the overrides file, else the FMA ID from crosswalk.csv, else
//      its UBERON ID, else a set-scoped `hra-female-<node>` ID; nodes with one ID that are the
//      same part (split, or left and right) are joined. Shared tissue IDs, one ID on different
//      parts, a sided label on both sides, or halves where one side has no ID stop the import
//      until decided; so do names whose side or kind of part disagrees with the node or position
//   5. finds each structure's body system: the ASCT+B organ first, the HRA system group in the
//      GLB second, names third; and its region from where it sits (classifyRegion)
//   6. the BodyParts3D duplicate and overlap checks, plus a check for surface patches that lie
//      on another structure; undecided cases stop the import (hra-female-overrides.json)
//   7. simplifies only where it cannot be seen (shape error at most DETAIL.error of each part),
//      recomputes normals, groups by system x region (split by triangle count)

import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Document } from '@gltf-transform/core';
import { BodySystemIdSchema, RegionIdSchema, StructureIdSchema } from '@helix/content-schema';
import { MeshoptSimplifier } from 'meshoptimizer';
import { assertInside, createIO } from './build-chunks.mjs';
import {
  OVERLAP,
  computeNormals,
  dedupeElements,
  explainRegion,
  findOverlaps,
  geometryHash,
  mergeContent,
  mergeVertices,
  parseChecksums,
  splitByTriangles,
} from './import-bodyparts3d.mjs';

/** The files of HRA v2.5 the female set is built from, relative to raw/hra/. */
export const HRA_FEMALE = {
  setId: 'hra-female',
  glb: 'united-female-v1.10/3d-vh-f-united.glb',
  crosswalk: 'united-female-v1.10/crosswalk.csv',
  metadata: 'united-female-v1.10/metadata.yaml',
  asctbCrosswalk: 'asct-b-3d-models-crosswalk-v1.10/asct-b-3d-models-crosswalk.csv',
  asctbMetadata: 'asct-b-3d-models-crosswalk-v1.10/metadata.yaml',
  doi: 'https://doi.org/10.48539/HBM637.DWBM.744',
  asctbDoi: 'https://doi.org/10.48539/HBM626.BRWN.943',
  /** The body frame (feet, centre) is taken from this node, so organs outside it cannot move it. */
  frameNode: 'VH_F_skin',
};

/** Credit line shown in the app from the asset manifest (CC BY 4.0 attribution). */
export const SOURCE_CREDIT =
  'Human Reference Atlas, 3D Reference Organ Set for Female v1.10, Kristen Browne and Heidi ' +
  'Schlehlein, HuBMAP, https://doi.org/10.48539/HBM637.DWBM.744, from Visible Human Project® ' +
  'data of the U.S. National Library of Medicine, licensed under CC BY 4.0 (modified)';
/** Source cited by every content entry (the HRA citation for this object). */
export const SOURCE = {
  title:
    'Browne K, Schlehlein H. 3D Reference Organ Set for Female, v1.10. Human Reference Atlas ' +
    '(HuBMAP), 2026 (CC BY 4.0)',
  url: HRA_FEMALE.doi,
};

/**
 * Detail level of the imported meshes. HRA parts are very dense (an eye has 25 parts and
 * 400k triangles, the right breast fat 374k), so each part is simplified until its shape
 * error reaches `error` of the part's size (0.1%: 0.2 mm on a 20 cm organ, below what a screen
 * shows) but never more than `maxAbsoluteError` metres (0.5 mm), so large parts such as the
 * skin keep their surface detail; and never below `minTriangles`. Open borders stay put.
 */
export const DETAIL = { error: 0.001, maxAbsoluteError: 0.0005, minTriangles: 64 };

/** Triangles per GLB before a group is split (keeps compressed chunks well under 3 MB). */
export const MAX_TRIANGLES_PER_PART = 350_000;

/**
 * A surface patch (crosswalk node type "surface") lies on another structure when this share
 * of its vertices is within `onSurfaceDistance` metres of that structure's surface: it was cut
 * from that mesh and would z-fight with it. (The liver impressions lie 0.02 mm on the liver
 * capsule; the knee landmarks float 3 to 13 mm off the femur, so they are separate parts.)
 */
export const SURFACE = { onShare: 0.8, onSurfaceDistance: 0.0005 };

const DEFAULT_OUT_ROOT = fileURLToPath(new URL('../out/', import.meta.url));
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// ---------------------------------------------------------------------------------------
// Download integrity

/**
 * A checksum entry must be a plain path inside the raw folder (forward slashes, no `..`,
 * not absolute), so the checksum file cannot point the importer at other files.
 */
export function safeRelativePath(path) {
  // POSIX rules on every platform (the checksum file always uses forward slashes): no
  // backslashes, no drive letters (C:...), no empty, `.` or `..` parts.
  if (!path || posix.isAbsolute(path) || path.includes('\\') || /^[a-z]:/i.test(path)) {
    return false;
  }
  const parts = path.split('/');
  return !parts.some((p) => p === '' || p === '.' || p === '..') && posix.normalize(path) === path;
}

/**
 * Reads every file listed in the checksum file and checks its SHA-256 on the same bytes it
 * returns, so the import uses exactly the verified data and no unlisted file. Lists every
 * problem at once.
 */
export async function readVerified(rawDir, checksumFile, required = []) {
  const expected = parseChecksums(await readFile(checksumFile, 'utf8'));
  const problems = [];
  for (const file of required) {
    if (!expected.has(file)) problems.push(`${file}: not listed in the checksum file`);
  }
  const files = new Map();
  for (const [file, sum] of [...expected].sort(([a], [b]) => byText(a, b))) {
    if (!safeRelativePath(file)) {
      problems.push(`${file}: checksum entries must be relative paths inside the raw folder`);
      continue;
    }
    let bytes;
    try {
      bytes = await readFile(join(rawDir, file));
    } catch {
      problems.push(`${file}: missing from ${rawDir}`);
      continue;
    }
    const actual = createHash('sha256').update(bytes).digest('hex');
    if (actual !== sum) problems.push(`${file}: expected sha256 ${sum}, got ${actual}`);
    else files.set(file, bytes);
  }
  if (problems.length > 0) {
    throw new Error(
      [
        `The HRA download does not match ${checksumFile}:`,
        ...problems.map((p) => `  - ${p}`),
        'Download the files again (docs/research/human-reference-atlas.md, section 5). If HRA',
        'published a new release on purpose, update the checksums and asset-pipeline/sources.md.',
      ].join('\n'),
    );
  }
  return files;
}

/** Stops unless the object's metadata still says CC BY 4.0 and names the expected DOI. */
export function checkMetadata(text, doi) {
  const problems = [];
  if (!/creativecommons\.org\/licenses\/by\/4\.0/.test(text)) {
    problems.push('the licence is not CC BY 4.0');
  }
  if (!new RegExp(`^doi:\\s*${doi.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'm').test(text)) {
    problems.push(`the DOI is not ${doi}`);
  }
  if (problems.length > 0) {
    throw new Error(`HRA metadata.yaml: ${problems.join('; ')}. Check the licence before use.`);
  }
}

// ---------------------------------------------------------------------------------------
// Crosswalks

/** Parses CSV (RFC 4180: quoted fields, doubled quotes, CRLF or LF). */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const noId = (id) => !id || id === '-';

/** crosswalk.csv (`node_name,OntologyID,label`) → node name → { ontologyId, label }. */
export function readCrosswalk(text) {
  const [header, ...rows] = parseCsv(text);
  if (header?.join(',') !== 'node_name,OntologyID,label') {
    throw new Error(`crosswalk.csv: unexpected header "${header?.join(',')}"`);
  }
  const map = new Map();
  for (const [node, id, label] of rows) {
    if (!node) continue;
    const entry = { ontologyId: noId(id) ? null : id.trim(), label: label?.trim() ?? '' };
    const old = map.get(node);
    if (old && old.ontologyId !== entry.ontologyId) {
      throw new Error(
        `crosswalk.csv: ${node} has two IDs (${old.ontologyId}, ${entry.ontologyId})`,
      );
    }
    map.set(node, entry);
  }
  return map;
}

/**
 * The ASCT+B crosswalk → node name → { organ, nodeType, ontologyId, label }. Its header row
 * starts with `anatomical_structure_of`; rows above it are the title block. The table covers
 * both bodies, and nodes shared by them (Allen brain, lymph node) are listed once per body: a
 * node keeps its female (`#VHF...`) row, else its first row.
 */
export function readAsctbCrosswalk(text) {
  const rows = parseCsv(text);
  const start = rows.findIndex((r) => r[0] === 'anatomical_structure_of');
  if (start < 0) throw new Error('ASCT+B crosswalk: no header row');
  const header = rows[start];
  const col = (name) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`ASCT+B crosswalk: no "${name}" column`);
    return i;
  };
  const [organ, node, label, id, type] = [
    'anatomical_structure_of',
    'node_name',
    'label',
    'OntologyID',
    'node_type',
  ].map(col);
  const map = new Map();
  const female = (o) => /^#+VHF/.test(o ?? '');
  for (const r of rows.slice(start + 1)) {
    if (!r[node]) continue;
    if (map.has(r[node]) && (female(map.get(r[node]).organ) || !female(r[organ]))) continue;
    map.set(r[node], {
      organ: noId(r[organ]) ? null : r[organ].trim(),
      nodeType: r[type]?.trim() || null,
      ontologyId: noId(r[id]) ? null : r[id].trim(),
      label: noId(r[label]) ? '' : r[label].trim(),
    });
  }
  return map;
}

/** Nodes whose ID differs between the organ's crosswalk and the ASCT+B crosswalk. */
export function crosswalkConflicts(crosswalk, asctb, nodes) {
  const conflicts = [];
  for (const node of nodes) {
    const a = crosswalk.get(node)?.ontologyId ?? null;
    const b = asctb.get(node)?.ontologyId ?? null;
    if (a && b && a !== b) conflicts.push(`${node}: crosswalk.csv ${a}, ASCT+B ${b}`);
  }
  return conflicts;
}

/**
 * Our structure ID for an ontology ID (ADR 0008): `FMA:<number>` when the crosswalk gives one
 * (leading zeros dropped: HRA writes FMA:0329299), else `UBERON:<number>`; no ID otherwise.
 */
export function structureIdOf(ontologyId) {
  const fma = /^FMA:(\d+)$/.exec(ontologyId ?? '');
  if (fma) {
    const id = `FMA:${Number(fma[1])}`;
    return { id, kind: 'fma', normalised: id !== ontologyId };
  }
  if (/^UBERON:\d+$/.test(ontologyId ?? ''))
    return { id: ontologyId, kind: 'uberon', normalised: false };
  return { id: null, kind: 'none', normalised: false };
}

/** `VH_F_ilium_compact_bone_L` → `hra-female-ilium-compact-bone-l` (ADR 0008 set-scoped ID). */
export function setScopedId(node, setId = HRA_FEMALE.setId) {
  const slug = node
    .replace(/^VH_F_/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${setId}-${slug}`;
}

/**
 * What part a node is, without its side, piece or position suffixes: `VH_F_renal_papilla_L_a`
 * and `VH_F_renal_papilla_R_j` are both `renal_papilla`. Nodes that share an ontology ID are
 * joined only when their stems are equal (the same part, split or left and right).
 */
export function partStem(node) {
  let stem = node
    .replace(/^(VH_F_|Allen_|Yao_)/, '')
    .toLowerCase()
    .replace(/^(left|right)_/, '');
  const suffix = /_(l|r|left|right|[a-k]|\d+|upper|lower|middle|sup|inf|frontal|dome|base)$/;
  while (suffix.test(stem)) stem = stem.replace(suffix, '');
  return stem;
}

/** A name from the node name when the crosswalk has no usable label: `..._L` → "Left ...". */
export function nodeDisplayName(node) {
  const bare = node.replace(/^(VH_F_|Allen_|Yao_)/, '');
  const side = /_L$/.test(bare) ? 'Left ' : /_R$/.test(bare) ? 'Right ' : '';
  return displayName(`${side}${bare.replace(/_[LR]$/, '').replaceAll('_', ' ')}`, node);
}

/** Labels of tissue types: an ID like this never names one part, so never joins nodes. */
const TISSUE_LABEL = /\btissue\b/i;

/**
 * Structure ID, display name and reason for every node (ADR 0008), in this order: an expert's
 * decision from the overrides file (`id`, optional `en`); the crosswalk's FMA ID; its UBERON
 * ID; else a set-scoped ID. Run it over every GLB node, excluded ones too, so an exclusion
 * never changes another node's ID.
 *
 * Nodes sharing an ontology ID keep it, joined, when they are the same part (equal stems).
 * Everything else is listed in `notes` for a decision in the overrides file, with suggested
 * set-scoped IDs (the import stops until it is decided):
 * - a tissue ID shared by several nodes (it never names one part);
 * - one ID on different parts (the stem matching the label keeps it);
 * - a sided label ("left putamen") on nodes of both sides (the matching side keeps it).
 */
export function assignIds(entries, { overrideIds = new Map(), setId = HRA_FEMALE.setId } = {}) {
  const byOntology = new Map();
  for (const e of entries) {
    if (overrideIds.has(e.node)) continue;
    const { id } = structureIdOf(e.ontologyId);
    if (id) byOntology.set(id, [...(byOntology.get(id) ?? []), e]);
  }
  const keep = new Set();
  const notes = [];
  const note = (id, label, list, kept, why) => {
    for (const e of kept) keep.add(e.node);
    notes.push({
      id,
      label,
      nodes: list.map((e) => e.node),
      kept: kept.map((e) => e.node),
      why,
      suggested: Object.fromEntries(
        list.filter((e) => !kept.includes(e)).map((e) => [e.node, setScopedId(e.node, setId)]),
      ),
    });
  };
  for (const [id, list] of byOntology) {
    const label = list[0].label;
    if (list.length === 1) {
      keep.add(list[0].node);
      continue;
    }
    if (TISSUE_LABEL.test(label)) {
      note(id, label, list, [], 'tissue ID shared by different parts');
      continue;
    }
    const labelSide = sideOfName(label);
    if (labelSide && list.some((e) => sideOfName(e.node) && sideOfName(e.node) !== labelSide)) {
      note(
        id,
        label,
        list,
        list.filter((e) => sideOfName(e.node) === labelSide),
        'sided label on nodes of both sides',
      );
      continue;
    }
    if (new Set(list.map((e) => partStem(e.node))).size <= 1) {
      for (const e of list) keep.add(e.node);
      continue;
    }
    const wanted = label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    note(
      id,
      label,
      list,
      list.filter((e) => partStem(e.node) === wanted),
      'one ID for different parts',
    );
  }
  const ids = new Map();
  const taken = new Map();
  for (const e of entries) {
    const override = overrideIds.get(e.node);
    let result;
    if (override) {
      result = {
        id: override.id,
        kind: 'override',
        name: override.en ?? displayName(e.label, e.node),
        from: `override: ${override.reason}`,
      };
    } else if (keep.has(e.node)) {
      const { id, kind, normalised } = structureIdOf(e.ontologyId);
      result = { id, kind, normalised, name: displayName(e.label, e.node), from: 'crosswalk.csv' };
    } else {
      const { id: ontology } = structureIdOf(e.ontologyId);
      result = {
        id: setScopedId(e.node, setId),
        kind: 'set',
        name: nodeDisplayName(e.node),
        from: ontology
          ? `set-scoped: ${ontology} is shared by different parts`
          : 'set-scoped: no ontology ID',
      };
    }
    if (result.kind === 'set') {
      if (taken.has(result.id) && taken.get(result.id) !== e.node) {
        throw new Error(`${e.node} and ${taken.get(result.id)} would both get ${result.id}`);
      }
      taken.set(result.id, e.node);
    }
    ids.set(e.node, result);
  }
  return { ids, notes };
}

/**
 * Left and right halves of one part where only one side has an ontology ID (the Allen
 * olfactory bulb: left UBERON:0002264, right nothing). Without a decision the halves would get
 * unrelated IDs; each needs `nodes["<node>"].id` in the overrides file.
 */
export function oneSidedIds(entries, overrideIds = new Map()) {
  const byStem = new Map();
  for (const e of entries) {
    const side = sideOfName(e.node);
    if (!side || overrideIds.has(e.node)) continue;
    const key = partStem(e.node);
    byStem.set(key, [...(byStem.get(key) ?? []), { ...e, side }]);
  }
  const found = [];
  for (const [stem, list] of byStem) {
    const withId = list.filter((e) => structureIdOf(e.ontologyId).id);
    const without = list.filter((e) => !structureIdOf(e.ontologyId).id);
    if (withId.length === 0 || without.length === 0) continue;
    if (new Set(list.map((e) => e.side)).size < 2) continue;
    found.push({
      stem,
      withId: withId.map((e) => `${e.node} ${e.ontologyId}`),
      without: without.map((e) => e.node),
    });
  }
  return found.sort((a, b) => byText(a.stem, b.stem));
}

/** Words for the kind of part: a label and a node name naming different kinds disagree. */
const PART_KINDS = [
  ['artery', /\b(artery|arteries|arterial)\b/],
  ['vein', /\b(vein|veins|vena|venous)\b/],
  ['nerve', /\bnerves?\b/],
  ['muscle', /\bmuscles?\b/],
  ['ligament', /\bligaments?\b/],
  ['duct', /\bducts?\b/],
  ['tendon', /\btendons?\b/],
  ['valve', /\bvalves?\b/],
  ['gland', /\bglands?\b/],
  ['cartilage', /\bcartilages?\b/],
];
const kindsOf = (text) =>
  PART_KINDS.filter(([, re]) => re.test(text.toLowerCase().replaceAll('_', ' '))).map(([k]) => k);

/**
 * True when the name (from the crosswalk label) and the GLB node name name different kinds of
 * part (`VH_F_inferior_mesenteric_vein` labelled "superior mesenteric artery"). Errors that keep
 * the kind (an artery labelled as another artery) need a person; they are recorded in the
 * overrides file.
 */
export function labelDisagrees(name, node) {
  const a = kindsOf(name);
  const b = kindsOf(node.replace(/^(VH_F_|Allen_|Yao_)/, ''));
  return a.length > 0 && b.length > 0 && !a.some((k) => b.includes(k));
}

/** "Left putamen" → "Putamen"; "Head of caudate, left" → "Head of caudate". */
export function withoutSide(name) {
  const bare = name
    .replace(/^(left|right)\s+/i, '')
    .replace(/[\s,]+(left|right)$/i, '')
    .replace(/\s+(left|right)\s+/i, ' ');
  return bare.charAt(0).toUpperCase() + bare.slice(1);
}

/** FMA by number, then UBERON by number, then set-scoped IDs alphabetically. */
export function byStructureId(a, b) {
  const rank = (id) => (id.startsWith('FMA:') ? 0 : id.startsWith('UBERON:') ? 1 : 2);
  const num = (id) => Number(/:(\d+)$/.exec(id)?.[1] ?? 0);
  return rank(a) - rank(b) || num(a) - num(b) || (a < b ? -1 : a > b ? 1 : 0);
}

/** "left Lateral Basal Bronchopulmonary Segment" → "Left lateral basal bronchopulmonary segment". */
export function displayName(label, node) {
  const text = (label || node.replace(/^(VH_F_|Allen_|Yao_)/, '').replaceAll('_', ' ')).trim();
  const words = text.split(/\s+/);
  const tidy = words.map((w, i) =>
    i > 0 && /^[A-Z][a-z]+$/.test(w) && words.slice(1).filter((x) => /^[A-Z]/.test(x)).length > 1
      ? w.toLowerCase()
      : w,
  );
  const joined = tidy.join(' ');
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

// ---------------------------------------------------------------------------------------
// Geometry

export function boundsOf(positions) {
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
 * Applies a column-major 4x4 world matrix to positions (a new array). A matrix that mirrors
 * (negative determinant) also flips each triangle's winding, so faces still point outwards.
 */
export function bakeTransform(positions, indices, m) {
  const out = new Float32Array(positions.length);
  for (let i = 0; i < positions.length; i += 3) {
    const [x, y, z] = [positions[i], positions[i + 1], positions[i + 2]];
    out[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
    out[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    out[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
  }
  const det =
    m[0] * (m[5] * m[10] - m[9] * m[6]) -
    m[4] * (m[1] * m[10] - m[9] * m[2]) +
    m[8] * (m[1] * m[6] - m[5] * m[2]);
  let tris = indices;
  if (det < 0) {
    tris = Uint32Array.from(indices);
    for (let i = 0; i < tris.length; i += 3)
      [tris[i + 1], tris[i + 2]] = [tris[i + 2], tris[i + 1]];
  }
  return { positions: out, indices: tris, mirrored: det < 0 };
}

/** The translation that puts the frame's lowest point at y = 0 and its centre at x = z = 0. */
export const frameShift = ({ min, max }) => [
  -(min[0] + max[0]) / 2,
  -min[1],
  -(min[2] + max[2]) / 2,
];

/**
 * Checks from the data that the axes are the ones the research measured (and our output
 * uses): Y up (brain above knees), +Z front (sternum, breasts and corneas in front of the
 * vertebrae and spinal cord), +X the body's left (left-named parts at larger X than right).
 * Only a translation is applied, so a release with other axes must stop here.
 */
export function checkAxes(nodes) {
  // The Allen atlas brain is left out of the left/right test: its `_L` regions sit at -X
  // (reported by sideConflicts), so it would weaken the check for the rest of the body.
  const mean = (pattern, axis) => {
    const picked = nodes.filter(
      (n) => pattern.test(n.name) && !(axis === 0 && n.name.startsWith('Allen_')),
    );
    return picked.length === 0
      ? null
      : picked.reduce((sum, n) => sum + n.bounds.center[axis], 0) / picked.length;
  };
  const left = mean(/(_L(_[a-z])?$|_left(_|$)|^VH_F_left_)/, 0);
  const right = mean(/(_R(_[a-z])?$|_right(_|$)|^VH_F_right_)/, 0);
  const front = mean(/(sternum|mammary|cornea|patella)/, 2);
  const back = mean(/(vertebra_|spinal_cord)/, 2);
  const up = mean(/^Allen_|_eye_|cornea/, 1);
  const down = mean(/(knee|patella|meniscus|tibia)/, 1);
  if ([left, right, front, back, up, down].some((v) => v === null)) {
    throw new Error('Could not check the axes: left/right, front/back or head/knee parts missing');
  }
  const problems = [];
  if (!(left > right)) problems.push('left-named parts are not at +X');
  if (!(front > back)) problems.push('the front of the body is not at +Z');
  if (!(up > down)) problems.push('the head is not above the knees (+Y up)');
  if (problems.length > 0) {
    throw new Error(`HRA axes differ from the research: ${problems.join('; ')}`);
  }
  return { left, right, front, back, up, down };
}

/**
 * Removes triangles nobody would see: simplifies until the shape error reaches
 * `error` (relative to the part's size), keeping borders of open surfaces locked.
 */
export function simplifyDetail(
  positions,
  indices,
  { error, maxAbsoluteError = Infinity, minTriangles } = DETAIL,
) {
  const triangles = indices.length / 3;
  if (triangles <= minTriangles) return { positions, indices };
  // meshoptimizer measures error relative to the mesh's largest extent.
  const { min, max } = boundsOf(positions);
  const extent = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  const relative = extent > 0 ? Math.min(error, maxAbsoluteError / extent) : error;
  const [kept] = MeshoptSimplifier.simplify(
    Uint32Array.from(indices),
    Float32Array.from(positions),
    3,
    minTriangles * 3,
    relative,
    ['LockBorder'],
  );
  if (kept.length === indices.length) return { positions, indices };
  // Keep only the vertices the remaining triangles use.
  const remap = new Int32Array(positions.length / 3).fill(-1);
  const out = [];
  const tris = new Uint32Array(kept.length);
  for (let i = 0; i < kept.length; i++) {
    const v = kept[i];
    if (remap[v] === -1) {
      remap[v] = out.length / 3;
      out.push(positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]);
    }
    tris[i] = remap[v];
  }
  return { positions: Float32Array.from(out), indices: tris };
}

/** Distance from point p to triangle abc (closest-point method, Ericson 5.1.5). */
export function pointTriangleDistance(p, a, b, c) {
  const sub = (u, v) => [u[0] - v[0], u[1] - v[1], u[2] - v[2]];
  const dot = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const at = (o, u, s) => [o[0] + u[0] * s, o[1] + u[1] * s, o[2] + u[2] * s];
  const dist = (q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const ab = sub(b, a);
  const ac = sub(c, a);
  const ap = sub(p, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return dist(a);
  const bp = sub(p, b);
  const d3 = dot(ab, bp);
  const d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return dist(b);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return dist(at(a, ab, d1 / (d1 - d3)));
  const cp = sub(p, c);
  const d5 = dot(ab, cp);
  const d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return dist(c);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return dist(at(a, ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    return dist(at(b, sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6))));
  }
  const denominator = 1 / (va + vb + vc);
  return dist(at(at(a, ab, vb * denominator), ac, vc * denominator));
}

/** Grid cell size (metres) of the triangle index used by shareOnSurface. */
const CELL = 0.005;
const cellKey = (x, y, z) => `${x},${y},${z}`;

/**
 * Spatial index of a mesh's triangles for shareOnSurface: each triangle is listed in every
 * grid cell its bounding box (grown by `distance`) touches.
 */
export function triangleCells({ positions, indices }, distance = SURFACE.onSurfaceDistance) {
  const cells = new Map();
  for (let t = 0; t < indices.length; t += 3) {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < 3; k++) {
      for (let a = 0; a < 3; a++) {
        const v = positions[indices[t + k] * 3 + a];
        lo[a] = Math.min(lo[a], v);
        hi[a] = Math.max(hi[a], v);
      }
    }
    const [x0, y0, z0] = lo.map((v) => Math.floor((v - distance) / CELL));
    const [x1, y1, z1] = hi.map((v) => Math.floor((v + distance) / CELL));
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          const key = cellKey(x, y, z);
          let list = cells.get(key);
          if (!list) cells.set(key, (list = []));
          list.push(t);
        }
      }
    }
  }
  return { positions, indices, cells };
}

/** Share of a patch's vertices within `distance` of the other mesh's surface (its triangles). */
export function shareOnSurface(patch, other, distance = SURFACE.onSurfaceDistance) {
  const n = patch.positions.length / 3;
  if (n === 0) return 0;
  const vertex = (i) => [0, 1, 2].map((a) => other.positions[i * 3 + a]);
  let on = 0;
  for (let v = 0; v < n; v++) {
    const p = [0, 1, 2].map((a) => patch.positions[v * 3 + a]);
    const list = other.cells.get(cellKey(...p.map((x) => Math.floor(x / CELL)))) ?? [];
    for (const t of list) {
      const [a, b, c] = [0, 1, 2].map((k) => vertex(other.indices[t + k]));
      if (pointTriangleDistance(p, a, b, c) <= distance) {
        on++;
        break;
      }
    }
  }
  return on / n;
}

/**
 * Surface patches (ASCT+B node type "surface") that lie on a different structure's mesh:
 * they were cut from it and would z-fight with it. Each needs a decision.
 */
export function findPatchesOnSurfaces(elements) {
  const found = [];
  const indexes = new Map();
  const indexOf = (e) => {
    if (!indexes.has(e.id)) indexes.set(e.id, triangleCells(e));
    return indexes.get(e.id);
  };
  const near = (a, b) =>
    [0, 1, 2].every(
      (k) =>
        a.bounds.min[k] <= b.bounds.max[k] + SURFACE.onSurfaceDistance &&
        b.bounds.min[k] <= a.bounds.max[k] + SURFACE.onSurfaceDistance,
    );
  for (const patch of elements.filter((e) => e.nodeType === 'surface')) {
    for (const other of elements) {
      if (other.concept === patch.concept || !near(patch, other)) continue;
      const share = shareOnSurface(patch, indexOf(other));
      if (share >= SURFACE.onShare) {
        found.push({ patch, on: other, share: Math.round(share * 1000) / 1000 });
      }
    }
  }
  return found.sort((a, b) => byText(a.patch.id, b.patch.id) || byText(a.on.id, b.on.id));
}

/** Centres closer than this to the midline (metres) count as "midline" in sideConflicts. */
export const MIDLINE = 0.005;

/** "left" / "right" / null from a name: words, or HRA's `_L` / `_R` endings. */
export function sideOfName(name) {
  const left = /_L(_[a-z0-9]+)?$/.test(name) || /(^|[\s_])left([\s_]|$)/i.test(name);
  const right = /_R(_[a-z0-9]+)?$/.test(name) || /(^|[\s_])right([\s_]|$)/i.test(name);
  if (left === right) return null;
  return left ? 'left' : 'right';
}

/**
 * Structures whose side in the English name (from the crosswalk label) disagrees with the GLB
 * node name or with where the mesh sits (+X is the body's left). A data error in the source
 * for the anatomy expert, never fixed silently.
 */
export function sideConflicts(structures) {
  const found = [];
  for (const s of structures) {
    const label = sideOfName(s.name);
    if (!label) continue;
    const nodes = [...new Set(s.nodes.map(sideOfName))];
    const x = s.bounds.center[0];
    const position = x > MIDLINE ? 'left' : x < -MIDLINE ? 'right' : null;
    const nodeSide = nodes.length === 1 ? nodes[0] : null;
    if ((nodeSide && nodeSide !== label) || (position && position !== label)) {
      found.push({ id: s.id, name: s.name, label, node: nodeSide, position, x });
    }
  }
  return found;
}

/**
 * The Allen atlas brain inside the HRA body: how many of its sided regions sit on the side
 * their name says (`_L` at +X), and whether it faces the body's front and stands upright
 * (frontal pole, olfactory bulbs and gyrus rectus in front of the occipital pole and
 * cerebellum; the top of the hemispheres above the brainstem).
 */
export function brainOrientation(nodes) {
  const allen = nodes.filter((n) => n.name.startsWith('Allen_'));
  const sided = allen
    .map((n) => ({ side: sideOfName(n.name), x: n.bounds.center[0] }))
    .filter((n) => n.side && Math.abs(n.x) > MIDLINE);
  const mirrored = sided.filter((n) => (n.side === 'left') !== n.x > 0).length;
  const mean = (pattern, axis) => {
    const picked = allen.filter((n) => pattern.test(n.name));
    return picked.length === 0
      ? null
      : picked.reduce((sum, n) => sum + n.bounds.center[axis], 0) / picked.length;
  };
  const front = mean(/(frontal_pole|olfactory_bulb|gyrus_rectus)/, 2);
  const back = mean(/(occipital_pole|cerebell|vermis)/, 2);
  const top = mean(/(superior_frontal_gyrus|precuneus|paracentral|postcentral)/, 1);
  const bottom = mean(/(medulla|pons|pontine)/, 1);
  return {
    regions: allen.length,
    sided: sided.length,
    mirrored,
    mirroredShare: sided.length === 0 ? 0 : mirrored / sided.length,
    front,
    back,
    top,
    bottom,
    facesFront: front === null || back === null ? null : front > back,
    upright: top === null || bottom === null ? null : top > bottom,
  };
}

/**
 * Checks the brain against the overrides file. `brain.sides: "unconfirmed-mirrored"` records
 * that the source brain is mirrored left to right (its regions are then named without a side);
 * the import stops if the source changes (a fixed release must not keep the workaround), if a
 * mirrored brain is not recorded, or if the brain does not face forward or stand upright.
 */
export function checkBrain(orientation, decision) {
  const problems = [];
  if (orientation.regions === 0) return problems;
  if (orientation.facesFront === false) problems.push('the brain does not face the front (+Z)');
  if (orientation.upright === false) problems.push('the brain is upside down (+Y)');
  const pct = Math.round(orientation.mirroredShare * 100);
  if (decision?.sides === 'unconfirmed-mirrored') {
    if (orientation.mirroredShare < 0.9) {
      problems.push(
        `overrides brain.sides says the brain is mirrored, but only ${pct}% of its sided regions are: ` +
          'the source changed; remove the entry and check the brain sides',
      );
    }
  } else if (orientation.mirroredShare > 0.1) {
    problems.push(
      `${orientation.mirrored} of ${orientation.sided} sided brain regions (${pct}%) sit on the other side ` +
        'than their name: record it as brain.sides "unconfirmed-mirrored" in the overrides file, with a reason',
    );
  }
  return problems;
}

// ---------------------------------------------------------------------------------------
// Body systems

/**
 * ASCT+B organs (the `anatomical_structure_of` column, without `#` and version) → our body
 * system. First rule, because HRA curates it per organ. Drafts for the anatomy expert:
 * HRA files the mammary glands under the integumentary system and the palatine tonsils under
 * the digestive system; we follow it for the breast and file the tonsils as lymphatic (TA2:
 * lymphoid organs). Eyes are sense organs; their nerves stay nervous.
 */
export const ORGAN_SYSTEMS = {
  integumentary: ['VHFSkin', 'VHFAdipose', 'VHFLeftMammaryGland', 'VHFRightMammaryGland'],
  nervous: ['VHFAllenBrain', 'VHFBrain', 'VHFSpinalCord', 'VHFNervesLeftEye', 'VHFNervesRightEye'],
  'sense-organs': ['VHFLeftEye', 'VHFRightEye'],
  muscular: [
    'VHFMusclesLeftEye',
    'VHFMusclesRightEye',
    'VHFMusclesLeftKnee',
    'VHFMusclesRightKnee',
  ],
  cardiovascular: ['VHFHeart', 'VHFBloodVasculature'],
  digestive: [
    'VHFMouth',
    'VHFLiver',
    'VHFLiverDucts',
    'VHFGallbladder',
    'VHFGallbladderDucts',
    'VHFBiliaryTree',
    'VHFPancreas',
    'VHFPancreasDucts',
    'VHFSmallIntestine',
    'VHFLargeIntestine',
    'VHFOmentum',
    'VHFEpiploicAppendageOfTransverseColon',
  ],
  lymphatic: [
    'VHFSpleen',
    'VHFThymus',
    'VHFLymphNode',
    'VHFLeftPalatineTonsil',
    'VHFRightPalatineTonsil',
  ],
  respiratory: ['VHFLarynx', 'VHFTrachea', 'VHFMainBronchus', 'VHFLung'],
  urinary: [
    'VHFLeftKidney',
    'VHFRightKidney',
    'VHFLeftRenalPelvis',
    'VHFRightRenalPelvis',
    'VHFLeftUreter',
    'VHFRightUreter',
    'VHFUrinaryBladder',
  ],
  reproductive: [
    'VHFUterus',
    'VHFVagina',
    'VHFLeftOvary',
    'VHFRightOvary',
    'VHFLeftFallopianTube',
    'VHFRightFallopianTube',
    'VHFLigamentsUterusOvaries',
    'VHFPlacenta',
  ],
  skeletal: [
    'VHFVertebrae',
    'VHFIntervertebralDisk',
    'VHFPelvis',
    'VHFSternum',
    'VHFManubrium',
    'VHFLeftKnee',
    'VHFRightKnee',
    'VHFKneeLigamentsLeft',
    'VHFKneeLigamentsRight',
  ],
};

/** The HRA system groups in the GLB (second rule, for nodes without an ASCT+B organ). */
export const HRA_GROUP_SYSTEMS = {
  VH_F_integumentary_system: 'integumentary',
  VH_F_nervous_system: 'nervous',
  VH_F_muscular_system: 'muscular',
  VH_F_reproductive_system: 'reproductive',
  VH_F_digestive_system: 'digestive',
  VH_F_urinary_system: 'urinary',
  VH_F_circulatory_system: 'cardiovascular',
  VH_F_respiratory_system: 'respiratory',
  VH_F_lymphatic_system: 'lymphatic',
  VH_F_skeletal_system: 'skeletal',
};

/** Name rules (last; the knee group "VH_F_lower_limb" is a region, not a system). */
export const NAME_SYSTEM_RULES = [
  ['cardiovascular', /(arter|vein|vena)/],
  ['muscular', /(muscle|tendon)/],
  [
    'skeletal',
    /(bone|femur|tibia|fibula|patella|menisc|cartilage|ligament|condyle|enthesis|fossa|groove|perichond)/,
  ],
];

const ORGAN_SYSTEM = new Map(
  Object.entries(ORGAN_SYSTEMS).flatMap(([system, organs]) => organs.map((o) => [o, system])),
);

/** `#VHFHeartV1.1` → `VHFHeart`; `##VHFOmentum` → `VHFOmentum`. */
export const organKey = (organ) => organ?.replace(/^#+/, '').replace(/V\d+(\.\d+)*$/, '') ?? null;

/** A node's body system and the rule that decided it, or `system: null` with the reason. */
export function explainHraSystem({ name, organ, group }) {
  const key = organKey(organ);
  if (key) {
    const system = ORGAN_SYSTEM.get(key);
    if (system) return { system, rule: `ASCT+B organ "${key}"` };
    return { system: null, rule: `ASCT+B organ "${key}" is not in ORGAN_SYSTEMS` };
  }
  if (HRA_GROUP_SYSTEMS[group]) {
    return { system: HRA_GROUP_SYSTEMS[group], rule: `HRA group "${group}"` };
  }
  const n = name.toLowerCase();
  for (const [system, pattern] of NAME_SYSTEM_RULES) {
    const match = pattern.exec(n);
    if (match) return { system, rule: `name contains "${match[0]}"` };
  }
  return { system: null, rule: 'no organ, group or name rule' };
}

// ---------------------------------------------------------------------------------------
// Overrides

const SYSTEM_IDS = BodySystemIdSchema.options;
const REGION_IDS = RegionIdSchema.options;
const isStructureId = (id) => typeof id === 'string' && StructureIdSchema.safeParse(id).success;

/**
 * Reads and checks hra-female-overrides.json. `brain.sides: "unconfirmed-mirrored"` (see
 * checkBrain). Per GLB node (always with a `reason`), exactly one of: `exclude: true`; `id`
 * (a structure ID decided by a person, used instead of the crosswalk, optionally with a name
 * `en`: the way split IDs and reviewed UBERON to FMA mappings come in, ADR 0008); or
 * `acknowledge: ["side" | "label"]` (a side or label conflict known and left for the expert). Per structure: `exclude: true`, or corrections `en`, `system`, `region`.
 * `allowedOverlaps`: pairs of structure IDs or node names that may share space.
 */
export function parseHraOverrides(json) {
  const problems = [];
  const known = new Set(['$comment', 'brain', 'nodes', 'structures', 'allowedOverlaps']);
  for (const key of Object.keys(json)) if (!known.has(key)) problems.push(`unknown key "${key}"`);
  const reasoned = (where, entry) => {
    if (typeof entry.reason !== 'string' || !entry.reason.trim())
      problems.push(`${where}: needs a reason`);
  };
  let brain = null;
  if (json.brain !== undefined) {
    brain = json.brain;
    for (const key of Object.keys(brain)) {
      if (!['sides', 'reason'].includes(key)) problems.push(`brain: unknown "${key}"`);
    }
    if (brain.sides !== 'unconfirmed-mirrored') {
      problems.push('brain: sides must be "unconfirmed-mirrored"');
    }
    reasoned('brain', brain);
  }
  const nodes = new Map();
  for (const [node, entry] of Object.entries(json.nodes ?? {})) {
    const where = `nodes["${node}"]`;
    for (const key of Object.keys(entry)) {
      if (!['exclude', 'id', 'en', 'acknowledge', 'reason'].includes(key)) {
        problems.push(`${where}: unknown "${key}"`);
      }
    }
    const acknowledge = entry.acknowledge;
    const decisions =
      (entry.exclude === true) + (typeof entry.id === 'string') + (acknowledge !== undefined);
    if (decisions !== 1) {
      problems.push(`${where}: needs exactly one of "exclude": true, "id" or "acknowledge"`);
    }
    if (entry.exclude !== undefined && entry.exclude !== true) {
      problems.push(`${where}: exclude must be true`);
    }
    if (entry.id !== undefined && !isStructureId(entry.id)) {
      problems.push(`${where}: id must be a structure ID (ADR 0008)`);
    }
    if (entry.en !== undefined && (typeof entry.id !== 'string' || !entry.en?.trim?.())) {
      problems.push(`${where}: en (a name) goes with an id`);
    }
    if (
      acknowledge !== undefined &&
      (!Array.isArray(acknowledge) ||
        acknowledge.length === 0 ||
        acknowledge.some((a) => !['side', 'label'].includes(a)))
    ) {
      problems.push(`${where}: acknowledge must list "side" and/or "label"`);
    }
    reasoned(where, entry);
    nodes.set(node, entry);
  }
  const structures = new Map();
  for (const [id, entry] of Object.entries(json.structures ?? {})) {
    const where = `structures["${id}"]`;
    if (!isStructureId(id)) problems.push(`${where}: not a structure ID (ADR 0008)`);
    for (const key of Object.keys(entry)) {
      if (!['exclude', 'en', 'system', 'region', 'reason'].includes(key)) {
        problems.push(`${where}: unknown "${key}"`);
      }
    }
    const edits = ['en', 'system', 'region'].filter((k) => entry[k] !== undefined);
    if (entry.exclude !== undefined && entry.exclude !== true) {
      problems.push(`${where}: exclude must be true`);
    }
    if (entry.exclude === true && edits.length > 0) {
      problems.push(`${where}: an excluded structure cannot also have ${edits.join(', ')}`);
    }
    if (entry.exclude !== true && edits.length === 0) {
      problems.push(`${where}: needs "exclude", "en", "system" or "region"`);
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
    reasoned(where, entry);
    structures.set(id, entry);
  }
  const allowedOverlaps = (json.allowedOverlaps ?? []).map((entry, i) => {
    const ids = entry.ids ?? [];
    if (ids.length !== 2 || ids.some((id) => typeof id !== 'string' || !id)) {
      problems.push(`allowedOverlaps[${i}]: ids must be two structure IDs or node names`);
    }
    reasoned(`allowedOverlaps[${i}]`, entry);
    return { ids: [...ids].sort(byText), reason: entry.reason };
  });
  if (problems.length > 0) {
    throw new Error(
      `HRA overrides file is invalid:\n${problems.map((p) => `  - ${p}`).join('\n')}`,
    );
  }
  return { brain, nodes, structures, allowedOverlaps };
}

/**
 * A structure's English name: the overrides file's `en`, else its nodes' common name, else
 * the first node's label.
 */
function structureName(list, override) {
  if (override?.en) return override.en;
  const names = [...new Set(list.map((e) => e.name))];
  if (names.length === 1) return names[0];
  const first = list[0];
  const name = displayName(first.label, first.id);
  return first.sideUnconfirmed ? withoutSide(name) : name;
}

const unionBounds = (list) => {
  const min = [0, 1, 2].map((a) => Math.min(...list.map((b) => b.min[a])));
  const max = [0, 1, 2].map((a) => Math.max(...list.map((b) => b.max[a])));
  return { min, max, center: min.map((m, a) => (m + max[a]) / 2) };
};

/** A copy without the (large) geometry arrays, for the result and the report. */
function withoutGeometry(item) {
  const copy = { ...item };
  delete copy.positions;
  delete copy.indices;
  delete copy.hash;
  return copy;
}

const NO_OVERRIDES = { brain: null, nodes: new Map(), structures: new Map(), allowedOverlaps: [] };

// ---------------------------------------------------------------------------------------
// GLB

/** Positions and triangle indices of a primitive as plain arrays (any accessor type). */
function readPrimitive(primitive, where) {
  const mode = primitive.getMode();
  if (mode !== 4) throw new Error(`${where}: primitive mode ${mode}; only triangles are supported`);
  const accessor = primitive.getAttribute('POSITION');
  if (!accessor) throw new Error(`${where}: no POSITION attribute`);
  const count = accessor.getCount();
  const positions = new Float32Array(count * 3);
  const element = [0, 0, 0];
  for (let i = 0; i < count; i++) {
    accessor.getElement(i, element);
    positions.set(element, i * 3);
  }
  const index = primitive.getIndices();
  const indices = index
    ? Uint32Array.from(index.getArray())
    : Uint32Array.from({ length: count }, (_, i) => i);
  if (indices.length % 3 !== 0) throw new Error(`${where}: index count is not a multiple of 3`);
  return { positions, indices };
}

/** Every mesh node of the document, world transform baked, with its ancestor names. */
export function readMeshNodes(document) {
  const root = document.getRoot();
  const parentOf = new Map();
  for (const node of root.listNodes())
    for (const child of node.listChildren()) parentOf.set(child, node);
  const nodes = [];
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const name = node.getName();
    const ancestors = [];
    for (let p = parentOf.get(node); p; p = parentOf.get(p)) ancestors.unshift(p.getName());
    const positions = [];
    const indices = [];
    let rawTriangles = 0;
    for (const [i, primitive] of mesh.listPrimitives().entries()) {
      const part = readPrimitive(primitive, `${name} primitive ${i}`);
      const offset = positions.length / 3;
      for (const v of part.positions) positions.push(v);
      for (const t of part.indices) indices.push(t + offset);
      rawTriangles += part.indices.length / 3;
    }
    const matrix = node.getWorldMatrix();
    const identity = matrix.every((v, i) => v === (i % 5 === 0 ? 1 : 0));
    const baked = bakeTransform(Float32Array.from(positions), Uint32Array.from(indices), matrix);
    const welded = mergeVertices(baked.positions, baked.indices);
    nodes.push({
      name,
      ancestors,
      transformed: !identity,
      rawTriangles,
      positions: welded.positions,
      indices: welded.indices,
      duplicateTriangles: welded.duplicates,
      bounds: boundsOf(welded.positions),
    });
  }
  return nodes.sort((a, b) => byText(a.name, b.name));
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

/**
 * Runs the HRA female import (see the file header). Returns everything the report needs.
 * Throws, listing every problem, when the download, crosswalks or overrides do not match.
 */
export async function importHraFemale({
  rawDir,
  checksumFile,
  glbDir,
  contentFile,
  outRoot = DEFAULT_OUT_ROOT,
  overridesFile = null,
  lastImportFile = null,
  files = HRA_FEMALE,
  detail = DETAIL,
  maxTrianglesPerPart = MAX_TRIANGLES_PER_PART,
  log = console.log,
}) {
  assertInside(glbDir, outRoot);
  const data = await readVerified(rawDir, checksumFile, [
    files.glb,
    files.crosswalk,
    files.metadata,
    files.asctbCrosswalk,
    files.asctbMetadata,
  ]);
  log(`Checked ${data.size} HRA files`);
  checkMetadata(data.get(files.metadata).toString('utf8'), files.doi);
  checkMetadata(data.get(files.asctbMetadata).toString('utf8'), files.asctbDoi);
  const crosswalk = readCrosswalk(data.get(files.crosswalk).toString('utf8'));
  const asctb = readAsctbCrosswalk(data.get(files.asctbCrosswalk).toString('utf8'));
  const overrides = overridesFile
    ? parseHraOverrides(JSON.parse(await readFile(overridesFile, 'utf8')))
    : NO_OVERRIDES;

  // 1. Mesh nodes, world transforms baked.
  const io = await createIO();
  const glb = data.get(files.glb);
  const document = await io.readBinary(new Uint8Array(glb.buffer, glb.byteOffset, glb.byteLength));
  data.clear();
  const nodes = readMeshNodes(document);
  if (nodes.length === 0) throw new Error('The HRA GLB has no mesh nodes');
  const transformed = nodes.filter((n) => n.transformed).map((n) => n.name);
  log(`Read ${nodes.length} mesh nodes (${transformed.length} with a node transform, baked)`);

  const problems = crosswalkConflicts(
    crosswalk,
    asctb,
    nodes.map((n) => n.name),
  );
  const nodeNames = new Set(nodes.map((n) => n.name));
  for (const [node] of overrides.nodes) {
    if (!nodeNames.has(node)) problems.push(`overrides: node ${node} is not in the GLB`);
  }
  if (problems.length > 0)
    throw new Error(`HRA crosswalk problems:\n  - ${problems.join('\n  - ')}`);

  // 2. Axes, then translation only: the skin's feet to y = 0, centred in X and Z.
  const axes = checkAxes(nodes);
  const frame = nodes.find((n) => n.name === files.frameNode);
  if (!frame) throw new Error(`Frame node ${files.frameNode} is not in the GLB`);
  const shift = frameShift(frame.bounds);
  for (const n of nodes) {
    for (let i = 0; i < n.positions.length; i += 3) {
      n.positions[i] += shift[0];
      n.positions[i + 1] += shift[1];
      n.positions[i + 2] += shift[2];
    }
    n.bounds = boundsOf(n.positions);
  }
  const height = frame.bounds.max[1] - frame.bounds.min[1];
  const frameBounds = boundsOf(frame.positions);
  log(
    `Body height ${height.toFixed(3)} m (${files.frameNode}); shift ${shift.map((v) => v.toFixed(4)).join(', ')} m`,
  );
  const brain = brainOrientation(nodes);
  const brainProblems = checkBrain(brain, overrides.brain);
  if (brainProblems.length > 0) {
    throw new Error(`Brain problems:\n  - ${brainProblems.join('\n  - ')}`);
  }
  const brainSidesUnconfirmed = overrides.brain?.sides === 'unconfirmed-mirrored';

  // 3. Structure IDs (ADR 0008), systems; excluded nodes are reported.
  const skipped = [];
  const elements = [];
  const normalisedIds = [];
  const systemProblems = [];
  const infos = nodes.map((n) => {
    const cw = crosswalk.get(n.name);
    const ab = asctb.get(n.name);
    return {
      node: n.name,
      ontologyId: cw?.ontologyId ?? ab?.ontologyId ?? null,
      label: cw?.label || ab?.label || '',
      organ: organKey(ab?.organ) ?? null,
      rawOrgan: ab?.organ ?? null,
      group: n.ancestors[1] ?? null,
      nodeType: ab?.nodeType ?? null,
      triangles: n.indices.length / 3,
    };
  });
  // IDs over every GLB node, excluded ones too, so an exclusion never changes another ID.
  const excludedNodes = new Set(
    [...overrides.nodes].filter(([, o]) => o.exclude).map(([node]) => node),
  );
  const overrideIds = new Map([...overrides.nodes].filter(([, o]) => typeof o.id === 'string'));
  const { ids, notes: idNotes } = assignIds(infos, { overrideIds, setId: files.setId });
  const idProblems = [];
  for (const n of idNotes) {
    const open = n.nodes.filter((x) => !n.kept.includes(x) && !excludedNodes.has(x));
    if (open.length === 0) continue;
    idProblems.push(
      `${n.id} "${n.label}" (${n.why}${n.kept.length ? `; ${n.kept.join(', ')} keeps it` : ''}): ` +
        `set nodes[...].id for ${open.map((x) => `${x} (suggested ${n.suggested[x]})`).join(', ')}`,
    );
  }
  for (const h of oneSidedIds(
    infos.filter((i) => !excludedNodes.has(i.node)),
    overrideIds,
  )) {
    idProblems.push(
      `only one half of "${h.stem}" has an ID (${h.withId.join(', ')}): set nodes[...].id for ${h.without.join(', ')}`,
    );
  }
  if (idProblems.length > 0) {
    throw new Error(`Structure IDs need a decision (ADR 0008):\n  - ${idProblems.join('\n  - ')}`);
  }
  const acknowledged = (node, what) =>
    overrides.nodes.get(node)?.acknowledge?.includes(what) ?? false;
  const geometry = new Map(nodes.map((n) => [n.name, n]));
  for (const info of infos) {
    const { rawOrgan, ...rest } = info;
    const override = overrides.nodes.get(info.node);
    if (override?.exclude) {
      skipped.push({ ...rest, reason: 'excluded', detail: override.reason });
      continue;
    }
    const n = geometry.get(info.node);
    const { id, kind, normalised, name: idName, from } = ids.get(info.node);
    // A mirrored source brain: its regions are named without a side until the expert decides.
    const sideUnconfirmed = brainSidesUnconfirmed && info.organ === 'VHFAllenBrain';
    const name = sideUnconfirmed ? withoutSide(idName) : idName;
    if (normalised) normalisedIds.push({ node: info.node, from: info.ontologyId, to: id });
    const { system, rule } = explainHraSystem({
      name: info.node,
      organ: rawOrgan,
      group: info.group,
    });
    if (!system) systemProblems.push(`${info.node} (${id}): ${rule}`);
    elements.push({
      ...rest,
      id: info.node,
      concept: id,
      idKind: kind,
      name,
      sideUnconfirmed,
      idFrom: from,
      system,
      systemRule: rule,
      positions: n.positions,
      indices: n.indices,
      bounds: n.bounds,
      hash: geometryHash(n),
    });
  }
  if (systemProblems.length > 0) {
    throw new Error(
      `Nodes without a body system; add a rule:\n  - ${systemProblems.join('\n  - ')}`,
    );
  }

  // Labels and sides: a name that disagrees with its node or position stops the import unless
  // a person decided it (an id) or acknowledged it in the overrides file.
  const checkProblems = [];
  for (const e of elements) {
    if (overrideIds.has(e.id) || acknowledged(e.id, 'label')) continue;
    if (labelDisagrees(e.name, e.id)) {
      checkProblems.push(
        `${e.id} (${e.concept}) is named "${e.name}" by the crosswalk: a different kind of part ` +
          'than the node name; set nodes[...].id (and en) or acknowledge ["label"]',
      );
    }
  }
  const perConcept = new Map();
  for (const e of elements) perConcept.set(e.concept, [...(perConcept.get(e.concept) ?? []), e]);
  const sides = sideConflicts(
    [...perConcept].map(([concept, list]) => ({
      id: concept,
      name: structureName(list, overrides.structures.get(concept)),
      nodes: list.map((e) => e.id),
      bounds: unionBounds(list.map((e) => e.bounds)),
    })),
  );
  const sidesAcknowledged = [];
  for (const c of sides) {
    const list = perConcept.get(c.id);
    if (list.some((e) => acknowledged(e.id, 'side'))) {
      sidesAcknowledged.push({
        ...c,
        reason: list.map((e) => overrides.nodes.get(e.id)?.reason).find(Boolean),
      });
      continue;
    }
    checkProblems.push(
      `${c.id} "${c.name}" names the ${c.label} side, but its node is ${c.node ?? 'unsided'} and its mesh sits ` +
        `on the ${c.position ?? 'midline'} (x ${c.x.toFixed(3)} m): set nodes[...].id (and en) or acknowledge ["side"]`,
    );
  }
  // An acknowledgement that no longer matches a conflict means the source changed: say so.
  const conflictNodes = new Set(sides.flatMap((c) => perConcept.get(c.id).map((e) => e.id)));
  for (const [node, o] of overrides.nodes) {
    if (o.acknowledge?.includes('side') && !conflictNodes.has(node)) {
      checkProblems.push(`overrides: ${node} acknowledges a side conflict it no longer has`);
    }
    const e = elements.find((x) => x.id === node);
    if (o.acknowledge?.includes('label') && e && !labelDisagrees(e.name, e.id)) {
      checkProblems.push(`overrides: ${node} acknowledges a label conflict it no longer has`);
    }
  }
  if (checkProblems.length > 0) {
    throw new Error(`Names that disagree with the source:\n  - ${checkProblems.join('\n  - ')}`);
  }

  // 4. Structure overrides, then duplicates inside a structure, then shared space.
  const concepts = new Set(elements.map((e) => e.concept));
  for (const [id, o] of overrides.structures) {
    if (!concepts.has(id)) problems.push(`overrides: structure ${id} is not in this import`);
    else if (o.exclude) {
      for (const e of elements.filter((x) => x.concept === id)) {
        const { node, ontologyId, label, organ, group, nodeType, triangles } = e;
        skipped.push({
          ...{ node, ontologyId, label, organ, group, nodeType, triangles },
          reason: 'excluded',
          detail: o.reason,
        });
      }
    }
  }
  const kept = elements.filter((e) => !overrides.structures.get(e.concept)?.exclude);
  const byConcept = new Map();
  for (const e of kept) byConcept.set(e.concept, [...(byConcept.get(e.concept) ?? []), e]);
  const dedupe = [];
  const allIds = new Set(kept.map((e) => e.id));
  for (const [concept, list] of [...byConcept].sort(([a], [b]) => byStructureId(a, b))) {
    if (list.length < 2) continue;
    const result = dedupeElements(list, allIds);
    byConcept.set(concept, result.kept);
    for (const d of result.dropped) dedupe.push({ concept, ...d });
  }
  const remaining = [...byConcept.values()].flat();
  const systemOfConcept = new Map();
  for (const e of remaining) {
    const override = overrides.structures.get(e.concept)?.system;
    const system = override ?? e.system;
    const before = systemOfConcept.get(e.concept);
    if (before && before.system !== system) {
      problems.push(
        `${e.concept}: its nodes fall in two systems (${before.system} from ${before.node}, ` +
          `${system} from ${e.id}); set "system" for it in the overrides file`,
      );
    }
    systemOfConcept.set(e.concept, { system, node: e.id });
  }
  const isVessel = (concept) => systemOfConcept.get(concept)?.system === 'cardiovascular';
  const overlaps = findOverlaps(remaining, isVessel);
  const patches = findPatchesOnSurfaces(remaining);
  const allowed = (a, b) =>
    overrides.allowedOverlaps.some(({ ids }) =>
      [
        [a.concept, b.concept],
        [a.id, b.id],
      ].some((pair) => ids.join() === [...pair].sort(byText).join()),
    );
  for (const { ids } of overrides.allowedOverlaps) {
    for (const id of ids) {
      if (!concepts.has(id) && !nodeNames.has(id)) problems.push(`allowedOverlaps: ${id} unknown`);
    }
  }
  const pct = (v) => `${Math.round(v * 100)}%`;
  for (const p of overlaps.shared) {
    if (allowed(p.a, p.b)) continue;
    problems.push(
      `${p.a.id} (${p.a.concept}) and ${p.b.id} (${p.b.concept}) share ${pct(p.overlap)} of their space: ` +
        'exclude one (node or structure) in hra-female-overrides.json, or list the pair under allowedOverlaps',
    );
  }
  for (const p of overlaps.inside) {
    if (allowed(p.inner, p.outer)) continue;
    problems.push(
      `${p.inner.id} (${p.inner.concept}) lies ${pct(p.inside)} inside ${p.outer.id} (${p.outer.concept}): ` +
        'exclude one in hra-female-overrides.json, or list the pair under allowedOverlaps',
    );
  }
  for (const p of patches) {
    if (allowed(p.patch, p.on)) continue;
    problems.push(
      `surface patch ${p.patch.id} (${p.patch.concept}) lies on ${p.on.id} (${p.on.concept}) ` +
        `(${pct(p.share)} of its vertices): exclude it in hra-female-overrides.json, or list the pair under allowedOverlaps`,
    );
  }
  if (problems.length > 0) {
    throw new Error(`Overrides do not match the HRA download:\n  - ${problems.join('\n  - ')}`);
  }

  // 5. One mesh per structure: join its nodes, simplify invisible detail, find its region.
  const structures = [];
  let trianglesBefore = 0;
  let trianglesAfter = 0;
  for (const [concept, list] of [...byConcept].sort(([a], [b]) => byStructureId(a, b))) {
    const override = overrides.structures.get(concept);
    const positions = [];
    const indices = [];
    for (const e of list) {
      const part = simplifyDetail(e.positions, e.indices, detail);
      const offset = positions.length / 3;
      for (const v of part.positions) positions.push(v);
      for (const t of part.indices) indices.push(t + offset);
      trianglesBefore += e.indices.length / 3;
    }
    trianglesAfter += indices.length / 3;
    const first = list[0];
    const s = {
      id: concept,
      name: structureName(list, override),
      idKind: first.idKind,
      nodes: list.map((e) => e.id),
      nodeTypes: [...new Set(list.map((e) => e.nodeType ?? '?'))],
      organ: first.organ,
      system: systemOfConcept.get(concept).system,
      systemRule: override?.system ? `override: ${override.reason}` : first.systemRule,
      positions: Float32Array.from(positions),
      indices: Uint32Array.from(indices),
    };
    s.bounds = boundsOf(s.positions);
    const { region, rule } = explainRegion(s.bounds, height, s.system, s.name, []);
    [s.region, s.regionRule] = override?.region
      ? [override.region, `override: ${override.reason}`]
      : [region, rule];
    structures.push(s);
  }
  if (structures.length === 0) throw new Error('No HRA structure to import');

  // 6. Content: merge with reviewed work; the merged system and region decide the chunk.
  const generated = structures.map((s) => ({
    id: s.id,
    names: { en: s.name },
    system: s.system,
    region: s.region,
    sources: [SOURCE],
    review: { status: 'draft' },
  }));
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
  const lost = merged.changes.removed.filter((r) => r.reviewed);
  if (lost.length > 0) {
    throw new Error(
      `The import would drop reviewed content:\n${lost.map((r) => `  - ${r.id} ${r.name}`).join('\n')}`,
    );
  }
  const finalById = new Map(merged.content.structures.map((e) => [e.id, e]));
  for (const s of structures) {
    const e = finalById.get(s.id);
    if (e.system !== s.system) s.systemRule = `kept from the content file (importer: ${s.system})`;
    if (e.region !== s.region) s.regionRule = `kept from the content file (importer: ${s.region})`;
    s.system = e.system;
    s.region = e.region;
  }

  // 7. Groups, split by triangle count, top to bottom.
  await rm(glbDir, { recursive: true, force: true, maxRetries: 3 });
  await mkdir(glbDir, { recursive: true });
  const groups = new Map();
  for (const s of structures) {
    const key = `${s.system}__${s.region}`;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const summary = [];
  for (const [key, members] of [...groups].sort(([a], [b]) => byText(a, b))) {
    members.sort((a, b) => b.bounds.center[1] - a.bounds.center[1] || byText(a.id, b.id));
    const parts = splitByTriangles(members, maxTrianglesPerPart);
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

  await writeFile(contentFile, `${JSON.stringify(merged.content, null, 2)}\n`);
  if (lastImportFile) {
    const record = {
      $comment:
        'Generated by pnpm assets:hra-female: what the last import generated per structure, so the next import can tell a human edit in the content file from an importer change. Do not edit.',
      structures: Object.fromEntries(
        generated.map((g) => [g.id, { en: g.names.en, system: g.system, region: g.region }]),
      ),
    };
    await writeFile(lastImportFile, `${JSON.stringify(record, null, 2)}\n`);
  }

  return {
    nodes: nodes.map((n) => ({
      node: n.name,
      group: n.ancestors[1] ?? null,
      rawTriangles: n.rawTriangles,
      bounds: n.bounds,
    })),
    transformed,
    axes,
    shift,
    height,
    frameBounds,
    elements: elements.map((e) => withoutGeometry(e)),
    skipped: skipped.sort((a, b) => byText(a.node, b.node)),
    normalisedIds,
    idNotes,
    dedupe,
    overlaps,
    patches,
    overrides,
    structures: structures.map((s) => ({
      ...withoutGeometry(s),
      triangles: s.indices.length / 3,
    })),
    sides: sidesAcknowledged,
    brain,
    brainSidesUnconfirmed,
    trianglesBefore,
    trianglesAfter,
    groups: summary,
    contentChanges: merged.changes,
  };
}

export { OVERLAP };
