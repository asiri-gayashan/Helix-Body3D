// Markdown report of the HRA female import (reports/hra-female.md): what the body contains
// per system, what a full atlas would have that it lacks, counts, sizes and every decision
// the anatomy expert must confirm. Written by hra-female.mjs on every import.

import { HRA_FEMALE, SURFACE } from './import-hra.mjs';

/** A Markdown table with aligned columns, as Prettier writes it (so format checks pass). */
export function table(header, rows) {
  if (rows.length === 0) return ['None.'];
  const cells = [header, ...rows].map((r) => r.map((c) => String(c).replaceAll('|', '\\|')));
  const widths = header.map((_, i) => Math.max(3, ...cells.map((r) => r[i].length)));
  const line = (r) => `| ${r.map((c, i) => c.padEnd(widths[i])).join(' | ')} |`;
  return [line(cells[0]), line(widths.map((w) => '-'.repeat(w))), ...cells.slice(1).map(line)];
}

/**
 * Parts a full anatomy atlas has, checked against the GLB node names: a row is "absent" when
 * no node name matches. (Research section 3.8 listed these from the crosswalk; this checks
 * the GLB itself, open question 8.)
 */
export const FULL_ATLAS_CHECKS = [
  [
    'Skull and mandible',
    /(skull|cranium|cranial_bone|mandible|maxilla|frontal_bone|parietal_bone|occipital_bone|temporal_bone)/,
  ],
  ['Ribs and costal cartilages', /(_rib_|_rib$|ribs|costal)/],
  ['Clavicle and scapula', /(clavicle|scapula)/],
  ['Arm and hand bones', /(humerus|radius|ulna|carpal|metacarpal|phalan)/],
  ['Foot bones', /(tarsal|calcaneus|talus|metatars|navicular|cuboid|cuneiform)/],
  ['Stomach', /(stomach|gastric_(body|fundus)|pylor)/],
  ['Oesophagus', /(^|_)o?esophagus(_|$)/],
  ['Pharynx', /pharyn/],
  ['Thyroid gland', /thyroid_gland/],
  ['Adrenal glands', /(adrenal|suprarenal_gland)/],
  ['Urethra', /urethra/],
  ['Vulva', /(vulva|labi(a|um)_(majus|minus|majora|minora)|clitor)/],
  ['Ovarian vessels', /ovarian_(artery|vein)/],
  ['Aorta', /aort/],
  [
    'Limb arteries and veins',
    /(femoral_(artery|vein)|brachial_(artery|vein)|popliteal|radial_artery|saphenous)/,
  ],
  [
    'Spinal and limb nerves',
    /(sciatic|femoral_nerve|median_nerve|ulnar_nerve|radial_nerve|brachial_plexus|vagus|spinal_nerve)/,
  ],
  [
    'Muscles of the trunk and limbs',
    /(rectus_abdominis|deltoid|biceps|gluteus|pectoralis|latissimus|trapezius|diaphragm(_|$))/,
  ],
];

/** The kind of a final structure ID (decided IDs included). */
const kindOf = (id) =>
  id.startsWith('FMA:') ? 'fma' : id.startsWith('UBERON:') ? 'uberon' : 'set';

const kb = (n) => `${Math.round(n)} KB`;
const pct = (v) => `${Math.round(v * 100)}%`;
const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The report text. `atlas` is the hash-free index of the built chunks. */
export function formatHraReport(
  result,
  { atlas, systems, budgets, defaultLowDetailKb, lowDetail, maleStructures = [] },
) {
  const systemIds = systems.map((s) => s.id);
  const defaults = systems.filter((s) => s.defaultVisible).map((s) => s.id);
  const chunks = Object.entries(atlas.chunks);
  const sum = (list, key) => list.reduce((total, [, c]) => total + c[key], 0);
  const skippedBy = (reason) => result.skipped.filter((s) => s.reason === reason);
  const excluded = skippedBy('excluded');
  const shippedNodes = result.structures.reduce((n, s) => n + s.nodes.length, 0);
  const rawTriangles = result.nodes.reduce((n, x) => n + x.rawTriangles, 0);

  // Per system: what ships and what the GLB has that does not ship yet.
  const perSystem = systemIds.map((id) => {
    const list = chunks.filter(([, c]) => c.system === id);
    const structures = result.structures.filter((s) => s.system === id);
    return [
      id,
      structures.length,
      structures.reduce((n, s) => n + s.nodes.length, 0),
      structures.reduce((n, s) => n + s.triangles, 0).toLocaleString('en-US'),
      list.length,
      kb(sum(list, 'lowDetailKb')),
      kb(sum(list, 'detailedKb')),
    ];
  });

  // Per ASCT+B organ (or HRA group): nodes in the GLB, shipped by ID kind (ADR 0008), excluded.
  const organOf = (x) => x.organ ?? `(${x.group ?? 'no group'})`;
  const organs = new Map();
  const add = (x, key) => {
    const o = organOf(x);
    if (!organs.has(o)) organs.set(o, { fma: 0, uberon: 0, set: 0, excluded: 0 });
    organs.get(o)[key]++;
  };
  const shippedNodeSet = new Set(result.structures.flatMap((s) => s.nodes));
  for (const e of result.elements) if (shippedNodeSet.has(e.node)) add(e, kindOf(e.concept));
  for (const s of result.skipped) add(s, 'excluded');
  const organRows = [...organs]
    .sort(([a], [b]) => byText(a, b))
    .map(([organ, c]) => [
      organ,
      c.fma + c.uberon + c.set + c.excluded,
      c.fma,
      c.uberon,
      c.set,
      c.excluded,
    ]);
  const kinds = { fma: 0, uberon: 0, set: 0 };
  for (const s of result.structures) kinds[kindOf(s.id)]++;

  const nodeNames = result.nodes.map((n) => n.node);
  const fullAtlas = FULL_ATLAS_CHECKS.map(([label, pattern]) => {
    const found = nodeNames.filter((n) => pattern.test(n.toLowerCase()));
    return [
      label,
      found.length === 0
        ? 'absent from the GLB'
        : `${found.length} nodes: ${found.slice(0, 3).join(', ')}`,
    ];
  });

  // Same FMA ID in the BodyParts3D male: does our draft system agree?
  const male = new Map(maleStructures.map((s) => [s.id, s]));
  const systemDiffers = result.structures
    .filter((s) => male.has(s.id) && male.get(s.id).system !== s.system)
    .map(
      (s) =>
        `- ${s.id} ${s.name}: **${s.system}** here, ${male.get(s.id).system} in BodyParts3D (${s.systemRule})`,
    );
  const sharedWithMale = result.structures.filter((s) => male.has(s.id)).length;

  const merged = result.structures.filter((s) => s.nodes.length > 1);
  const decidedIds = [...result.overrides.nodes].filter(([, o]) => typeof o.id === 'string');
  const brain = result.brain;
  const surfaces = result.structures.filter((s) => s.nodeTypes.includes('surface'));
  const vertebraeShipped = result.structures.some((s) =>
    s.nodes.some((n) => /_(cervical|thoracic|lumbar)_vertebra_\d/.test(n)),
  );
  const lumbar6 = nodeNames.filter((n) => /lumbar_vertebra_6|sixth_lumbar/.test(n));
  const overrides = result.overrides;
  const perSystemLow = new Map(
    systemIds.map((id) => [
      id,
      sum(
        chunks.filter(([, c]) => c.system === id),
        'lowDetailKb',
      ),
    ]),
  );
  const lowOf = (ids) => ids.reduce((n, id) => n + perSystemLow.get(id), 0);
  // Default view proposal: systems in teaching priority (skin first, shown translucent by the
  // app), added while the low-detail total stays within 90% of the budget (10% headroom).
  const present = systemIds.filter((id) => perSystemLow.get(id) > 0);
  const priority = [
    'integumentary',
    'skeletal',
    'cardiovascular',
    'respiratory',
    'digestive',
    'urinary',
    'reproductive',
    'lymphatic',
    'muscular',
    'sense-organs',
    'nervous',
  ].filter((id) => present.includes(id));
  const proposal = [];
  for (const id of priority) {
    if (lowOf([...proposal, id]) > budgets.models.defaultLowDetailTotalMaxKb * 0.9) break;
    proposal.push(id);
  }

  const lines = [
    '# Human Reference Atlas female body: import report',
    '',
    'Generated by `pnpm assets:hra-female` on every import. Do not edit; change',
    '`hra-female-overrides.json` or the rules in `scripts/import-hra.mjs` (with a test).',
    'Everything here is a draft for the anatomy expert.',
    '',
    `- Source: HRA v2.5, "3D Reference Organ Set for United, Female" v1.10 (${HRA_FEMALE.doi}),`,
    '  CC BY 4.0, checked against `hra-female.sha256` (the GLB also matches the MD5 in the HRA DVC',
    '  pointer). Made from Visible Human Project data of the U.S. National Library of Medicine.',
    '- Its own model set (`apps/web/public/models/hra-female/`, `content/structures/hra-female.json`),',
    '  never mixed with the BodyParts3D male. **Incomplete body**: label it so in the app.',
    '',
    '## Summary',
    '',
    ...table(
      ['What', 'Count'],
      [
        ['Mesh nodes in the GLB', result.nodes.length],
        ['Triangles in the GLB', rawTriangles.toLocaleString('en-US')],
        [
          'Nodes with a node transform (baked)',
          `${result.transformed.length}: ${result.transformed.join(', ')}`,
        ],
        ['Nodes shipped', shippedNodes],
        ['Structures shipped (nodes that are one part joined)', result.structures.length],
        ['Structures with an FMA ID', kinds.fma],
        ['Structures with a UBERON ID (no FMA ID in the crosswalk)', kinds.uberon],
        ['Structures with a set-scoped ID (hra-female-...)', kinds.set],
        ['Nodes excluded by a decision', excluded.length],
        [
          'FMA IDs written with leading zeros (normalised)',
          result.normalisedIds.map((n) => `${n.from} -> ${n.to}`).join(', ') || 'none',
        ],
        [
          'Triangles shipped (detailed), before and after removing invisible detail',
          `${result.trianglesBefore.toLocaleString('en-US')} -> ${result.trianglesAfter.toLocaleString('en-US')}`,
        ],
        ['Structures that also exist (same FMA ID) in the BodyParts3D male', sharedWithMale],
      ],
    ),
    '',
    'Structure IDs follow ADR 0008: the FMA ID when the crosswalk has one, else its UBERON ID, else',
    'a set-scoped `hra-female-<node>` ID. Every mesh node ships except the decisions listed below.',
    '',
    '## Placement',
    '',
    `- Axes checked from the data: left-named parts at +X (mean x ${result.axes.left.toFixed(3)} vs ${result.axes.right.toFixed(3)} m),`,
    `  front at +Z (sternum, breasts, corneas, patellae z ${result.axes.front.toFixed(3)} vs vertebrae and spinal cord ${result.axes.back.toFixed(3)} m),`,
    `  head above knees (y ${result.axes.up.toFixed(3)} vs ${result.axes.down.toFixed(3)} m). Same axes as our output: no rotation.`,
    `- Translation only, from the skin (\`${HRA_FEMALE.frameNode}\`): (${result.shift.map((v) => v.toFixed(4)).join(', ')}) m, so the`,
    `  feet are at y = 0 and the body is centred in X and Z. Body height ${result.height.toFixed(3)} m; skin width`,
    `  ${(result.frameBounds.max[0] - result.frameBounds.min[0]).toFixed(3)} m (arms held away from the body),`,
    `  depth ${(result.frameBounds.max[2] - result.frameBounds.min[2]).toFixed(3)} m.`,
    '- Arms away from the body: the region rules (`classifyRegion`, measured on BodyParts3D with arms at',
    '  the sides) call anything more than 0.12 H from the midline "upper-limb". The only part in the',
    '  arms is the skin, which is "whole-body", so no structure is misplaced by the pose.',
    '- Normals are recomputed; per-part PBR colours, UVs, tangents and vertex colours are dropped.',
    '',
    '## Contents per body system',
    '',
    ...table(
      ['System', 'Structures', 'Nodes', 'Triangles (detailed)', 'Chunks', 'Low detail', 'Detailed'],
      perSystem,
    ),
    '',
    '### Per organ (ASCT+B `anatomical_structure_of`; HRA group in brackets where it has none)',
    '',
    'Node counts by the kind of structure ID they ship with.',
    '',
    ...table(['Organ', 'Nodes', 'FMA', 'UBERON', 'Set-scoped', 'Excluded'], organRows),
    '',
    '## What a full atlas has that this body lacks',
    '',
    'Checked against every node name in the GLB (not only the crosswalk):',
    '',
    ...table(['Part', 'In the HRA female GLB'], fullAtlas),
    '',
    'Muscles: only the extraocular muscles and rectus femoris with the quadriceps tendon at the knee.',
    'Skeleton: vertebrae, intervertebral discs, sternum and manubrium, hip bones (ilium only),',
    'sacrum, coccyx, and the knee sets (whole femur, tibia and fibula, patella, menisci, knee',
    'ligaments). No skull, ribs, shoulder girdle, arm, hand or foot bones.',
    ...(lumbar6.length > 0
      ? [
          '',
          `The GLB has a sixth lumbar vertebra and disc (${lumbar6.join(', ')}; no ID): a variant in the donor or a labelling error. Expert to confirm.`,
        ]
      : []),
    '',
    '## Sizes',
    '',
    `Low detail (lod 0): ${pct(lowDetail.ratio)} of triangles, shape error up to ${pct(lowDetail.error)}. Detailed (lod 1): the`,
    `import, simplified only to a shape error of 0.1% of each part and at most 0.5 mm. Budgets: every chunk`,
    `${budgets.models.chunkMaxKb} KB or less; default low-detail total ${budgets.models.defaultLowDetailTotalMaxKb} KB or less.`,
    '',
    ...table(
      ['Chunk', 'System', 'Region', 'Structures', 'Low detail', 'Detailed'],
      chunks.map(([base, c]) => [
        base,
        c.system,
        c.region,
        c.structureCount,
        kb(c.lowDetailKb),
        kb(c.detailedKb),
      ]),
    ),
    '',
    `- Totals: low detail ${kb(sum(chunks, 'lowDetailKb'))}, detailed ${kb(sum(chunks, 'detailedKb'))}, ${chunks.length * 2} files; largest chunk ${kb(Math.max(...chunks.map(([, c]) => Math.max(c.lowDetailKb, c.detailedKb))))}.`,
    `- Default-visible systems (content/systems.json: ${defaults.join(', ')}): ${kb(defaultLowDetailKb)} low detail.`,
    ...(vertebraeShipped
      ? []
      : [
          '  Without the vertebrae (UBERON IDs) that skeleton is only discs and knees floating in space.',
        ]),
    `- Proposed default view for this set (a Frontend decision): ${proposal.length === present.length ? 'every system with parts here' : proposal.join(' + ')},`,
    `  ${kb(lowOf(proposal))} low detail (budget ${budgets.models.defaultLowDetailTotalMaxKb} KB). Per system: ${present.map((id) => `${id} ${kb(perSystemLow.get(id))}`).join(', ')}.`,
    ...(lowOf(present) > budgets.models.defaultLowDetailTotalMaxKb
      ? [
          `  Every system together is ${kb(lowOf(present))}, over the budget: the others load when the student turns them on.`,
        ]
      : []),
    '',
    '## Structure IDs (ADR 0008)',
    '',
    `- ${kinds.fma} structures have an FMA ID, ${kinds.uberon} a UBERON ID and ${kinds.set} a set-scoped ID`,
    `  (${result.structures.filter((s) => kindOf(s.id) === 'set' && s.organ === 'VHFAllenBrain').length} of them Allen atlas brain regions, most without an ID in the crosswalk).`,
    '- Nodes that share one ontology ID are joined only when they are the same part (split pieces,',
    `  or left and right under an ID the ontology names once): ${merged.length} structures join ${merged.reduce((n, s) => n + s.nodes.length, 0)} nodes.`,
    '  Each shows as one tappable part (tapping the left kidney capsule selects both). Expert: say',
    '  where left and right must be separate; they then get set-scoped or FMA IDs in the overrides file.',
    "- Every ID that is not the crosswalk's own is a decision in the overrides file (shared IDs",
    '  split, one-sided halves, crosswalk errors). The import stops on any undecided case:',
    '',
    ...(decidedIds.length === 0
      ? ['  None.']
      : decidedIds.map(([node, o]) => `  - ${node} -> ${o.id}${o.en ? ` "${o.en}"` : ''}`)),
    '',
    '- A later expert-reviewed UBERON to FMA mapping comes in through `nodes["<node>"].id` in the',
    '  overrides file. UBERON (commit c2b056a, 9 Dec 2026) cross-references exactly one FMA ID for',
    '  407 of the 429 UBERON-only mesh nodes.',
    '',
    '<details><summary>Every joined structure</summary>',
    '',
    ...merged.map((s) => `- ${s.id} ${s.name}: ${s.nodes.join(', ')}`),
    '',
    '</details>',
    '',
    '## Checks and decisions for the anatomy expert',
    '',
    '### Duplicates, shared space, containment and surface patches',
    '',
    `- Duplicate meshes inside a structure: ${result.dedupe.length === 0 ? 'none' : result.dedupe.map((d) => `${d.element} (copy of ${d.duplicateOf}, ${d.kind})`).join(', ')}.`,
    `- Structures sharing 60% or more of their space: ${result.overlaps.shared.length === 0 ? 'none' : result.overlaps.shared.map((p) => `${p.a.id} / ${p.b.id} ${pct(p.overlap)}`).join(', ')}.`,
    `- A vessel inside another vessel, or a part inside another part of its structure: ${result.overlaps.inside.length === 0 ? 'none' : result.overlaps.inside.map((p) => `${p.inner.id} in ${p.outer.id} ${pct(p.inside)}`).join(', ')}.`,
    `- Surface patches lying on another structure (${pct(SURFACE.onShare)} of vertices within ${SURFACE.onSurfaceDistance * 1000} mm): ${result.patches.length === 0 ? 'none' : result.patches.map((p) => `${p.patch.id} on ${p.on.id}`).join(', ')}.`,
    `- Partial overlaps (40 to 60%, no action): ${result.overlaps.partial.length === 0 ? 'none' : result.overlaps.partial.map((p) => `${p.a.id} / ${p.b.id} ${pct(p.overlap)}`).join(', ')}.`,
    '  The overlap checks voxelise closed meshes; open surface patches are covered by the patch check.',
    '',
    '### Decisions in `hra-female-overrides.json` (defaults to confirm)',
    '',
    ...(overrides.brain
      ? [`- Brain: sides "${overrides.brain.sides}". ${overrides.brain.reason}`]
      : []),
    ...(overrides.nodes.size + overrides.structures.size + overrides.allowedOverlaps.length === 0
      ? ['None.']
      : [
          ...[...overrides.nodes].map(
            ([node, o]) =>
              `- Node ${node}: ${o.exclude ? 'excluded' : o.id ? `ID ${o.id}${o.en ? `, named "${o.en}"` : ''}` : `${o.acknowledge.join(' and ')} conflict acknowledged`}. ${o.reason}`,
          ),
          ...[...overrides.structures].map(
            ([id, o]) =>
              `- Structure ${id}: ${
                o.exclude
                  ? 'excluded'
                  : Object.entries(o)
                      .filter(([k]) => k !== 'reason')
                      .map(([k, v]) => `${k} = ${v}`)
                      .join(', ')
              }. ${o.reason}`,
          ),
          ...overrides.allowedOverlaps.map(
            (o) => `- Allowed overlap ${o.ids.join(' / ')}: ${o.reason}`,
          ),
        ]),
    '',
    '### Other points to confirm',
    '',
    '- Systems follow the ASCT+B organ first. Departures from the HRA grouping in the GLB: the eyes',
    '  are sense organs (HRA: nervous system), the palatine tonsils lymphatic (HRA: digestive), the',
    '  knee bones, menisci and ligaments skeletal (HRA: "lower limb"). The mammary glands stay',
    '  integumentary as in HRA.',
    `- ${surfaces.length} structures are HRA "surface" nodes (parts of an organ's outer surface, such as`,
    '  bronchopulmonary segments, spleen surfaces and femoral condyles). Those lying on another mesh',
    '  are decided above; the rest are separate meshes. The knee landmarks (condyles, trochlear groove, intercondylar',
    '  fossa) float 3 to 13 mm off the femur and its articular cartilage: keep or exclude?',
    '- The full-term placenta and umbilical cord sit outside the non-pregnant body: excluded (above).',
    '- Region thresholds come from the BodyParts3D male (fractions of body height). The hepatic veins',
    '  fall in the thorax by the 0.70 H rule, as some do in the male set: a rule question for both sets.',
    `- **Brain** (Allen atlas, ${brain.regions} regions): faces the front (${brain.facesFront}; front z ${brain.front?.toFixed(3)} m, back ${brain.back?.toFixed(3)} m) and stands upright`,
    `  (${brain.upright}; top y ${brain.top?.toFixed(3)} m, brainstem ${brain.bottom?.toFixed(3)} m), checked on every import. ${brain.mirrored} of ${brain.sided} sided`,
    `  nodes sit on the other side than their name${result.brainSidesUnconfirmed ? ': sided brain regions are named without Left/Right (see the brain decision above)' : ''}.`,
    ...(result.sides.length > 0
      ? [
          '- Side conflicts acknowledged in the overrides file (the name, node and crosswalk agree; the mesh',
          "  sits on the other side of the midline; +X is the body's left). The import stops on any other:",
          '',
          ...result.sides.map(
            (c) =>
              `  - ${c.id} "${c.name}": mesh centre x ${c.x.toFixed(3)} m (${c.position ?? 'midline'})`,
          ),
          '',
        ]
      : []),
    ...(systemDiffers.length > 0
      ? [
          '- Same FMA ID, different draft system than in the BodyParts3D male:',
          '',
          ...systemDiffers.map((l) => `  ${l}`),
        ]
      : [
          '- Every structure that also exists in the BodyParts3D male has the same draft system there.',
        ]),
    '',
    '## Every shipped structure',
    '',
    'ID, English name (draft, from the crosswalk label), system (rule), region (rule), GLB nodes.',
    '',
    ...[...result.structures]
      .sort((a, b) => byText(a.system, b.system) || byText(a.name, b.name))
      .map(
        (s) =>
          `- ${s.id} ${s.name}: **${s.system}** (${s.systemRule}); **${s.region}** (${s.regionRule}); ${s.nodes.join(', ')}`,
      ),
    '',
  ];
  return lines.join('\n');
}
