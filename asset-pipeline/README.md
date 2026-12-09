# Asset pipeline

Turns raw anatomy meshes into small, compressed, versioned GLB chunks plus `manifest.json` (see ADR 0003).

## Flow

```text
BodyParts3D download                                 raw/bodyparts3d/        (not in git)
  -> scripts/import-bodyparts3d.mjs (no Blender needed):
       check the download against bodyparts3d.sha256 (stops if a file differs or is missing,
       or if an archive, OBJ or folder is there that the checksum file does not list),
       read the IS-A OBJ archive (zip entries capped at 64 MB each, 1.5 GB in all),
       find each element's FMA concept (header; else its mirror file FJxxxxM; else the most
       specific owner), drop duplicate meshes inside a structure, stop if two structures
       share a mesh, a vessel lies inside another vessel, or a mesh lies inside another mesh
       of its own structure, and bodyparts3d-overrides.json does not decide it,
       join parts of the same structure, join duplicate vertices and drop repeated triangles,
       find the body system (tissue type, then organ membership, then names),
       rotate to Y-up facing +Z in metres, find the region (name, ancestors, position),
       merge with the content file (keeps reviewed work and human edits; see content/README.md),
       group by the merged system x region (split above 350k triangles)
  -> out/bodyparts3d-glb/<system>__<region>[__<part>].glb  (not in git)
     content/structures/bodyparts3d.json (draft names merged with reviewed work, in git)
     reports/bodyparts3d-duplicates.md   (every duplicate, shared mesh and decision, in git)
     reports/bodyparts3d-changes.md      (what the last changing import changed, in git)
     reports/bodyparts3d-decided-by.md   (the rule behind every system and region, in git)
     bodyparts3d-last-import.json        (what this import generated, in git; do not edit)
  -> scripts/build-chunks.mjs: dedup, weld, prune, simplify (low detail), meshopt
  -> apps/web/public/models/bodyparts3d/: hashed chunks + minified manifest.json (not in git)
     content/structures/bodyparts3d.atlas.json (hash-free index of the chunks, in git; CI checks it)
  -> stops with an error if a chunk or the default low-detail total breaks tests/perf/budgets.json
  -> upload to the CDN
```

```text
Human Reference Atlas download (united female v1.10)  raw/hra/                (not in git)
  -> scripts/import-hra.mjs (no Blender needed), run by scripts/hra-female.mjs:
       read only the files hra-female.sha256 lists, checking each SHA-256 on the bytes it uses,
       check the licence and DOI in both metadata.yaml files,
       bake each mesh node's world transform, join duplicate vertices, drop repeated triangles,
       check the axes from the data (left at +X, front at +Z, Y up), then translate only:
       the skin's feet to y = 0, centred in X and Z,
       check the brain (faces front, upright, left/right as recorded in the overrides),
       structure ID (ADR 0008) over every node: a decision in the overrides, else FMA from
       crosswalk.csv, else UBERON, else hra-female-<node>; nodes with one ID joined only when
       they are the same part; shared or one-sided IDs and names whose side or kind of part
       disagrees with the node or position stop the import until decided,
       body system: ASCT+B organ, then the HRA group in the GLB, then names; region by position,
       the BodyParts3D duplicate and overlap checks plus a surface-patch check, decided in
       hra-female-overrides.json, simplify invisible detail (0.1% and at most 0.5 mm), recompute
       normals
  -> out/hra-female-glb/<system>__<region>.glb       (not in git)
     content/structures/hra-female.json              (draft names merged with reviewed work, in git)
     reports/hra-female.md                           (contents, gaps, sizes and decisions, in git)
     hra-female-last-import.json                     (what this import generated, in git)
  -> scripts/build-chunks.mjs (same budgets), built in out/hra-female-stage/ and published
     with the content file only when every check passes (old files restored if publishing
     fails) -> apps/web/public/models/hra-female/
     content/structures/hra-female.atlas.json        (hash-free index, in git; CI checks it)
```

The HRA female is its own model set: it is never mixed with the BodyParts3D male, and it is an
incomplete body (see `reports/hra-female.md`). Other sources get their own importer, or Blender
scripts (`blender/`) where cleanup is needed, and end in the same `build-chunks.mjs` step.

### Current HRA female output

|                    |                                                                          |
| ------------------ | ------------------------------------------------------------------------ |
| Structures         | 771 from 928 mesh nodes (287 FMA, 269 UBERON, 215 set-scoped), 56 chunks |
| Low detail (lod 0) | 10% of triangles, shape error ≤ 2%; skeletal 297 KB, all systems 2.1 MB  |
| Detailed (lod 1)   | all systems 10.5 MB; largest chunk 1.6 MB                                |
| Run time           | about 95 s                                                               |

### Current BodyParts3D output

|                    |                                                                         |
| ------------------ | ----------------------------------------------------------------------- |
| Structures         | 1,642 in 12 systems, 46 groups, 92 chunks                               |
| Low detail (lod 0) | 10% of triangles, shape error ≤ 2%; skeleton 643 KB, all systems 5.1 MB |
| Detailed (lod 1)   | all systems 29 MB; largest chunk 1.6 MB                                 |
| Run time           | about 45 s (includes the checksum and overlap checks)                   |

### Files you edit

- `bodyparts3d-overrides.json`: human decisions, each with a `reason`. Per structure:
  `exclude` or `aliasOf` (no mesh and no content entry; an alias is only recorded in the
  atlas index, the app does not resolve it yet), corrections `en`, `system`, `region` that win
  over the importer, and `dropReviewedContent` to accept that a reviewed entry leaves the content
  file. Per element file: a new `concept` or `exclude`. `allowedOverlaps`: pairs of structure IDs
  or element files that may share space. The import stops when two structures share a mesh
  (60% or more of their space), a vessel lies 90% or more inside another vessel, a mesh lies
  85% or more inside another mesh of the same structure, a reviewed entry would be dropped, or
  an entry names a structure that no longer exists, and this file does not decide it. The
  current entries are defaults the anatomy expert must confirm (see
  `reports/bodyparts3d-duplicates.md`).
- `hra-female-overrides.json`: the same kind of decisions for the HRA female. `brain.sides`
  records that the source brain is mirrored (the import stops if that changes). By GLB node
  name: `exclude`, an `id` (optionally with a name `en`; how split IDs, crosswalk errors and
  reviewed UBERON to FMA mappings come in), or `acknowledge: ["side" | "label"]` for a known
  conflict left to the expert. By structure ID (`exclude`, `en`,
  `system`, `region`), plus `allowedOverlaps`; each with a `reason`. `hra-female.sha256`:
  the five HRA files the importer may read. Body-system rules (`ORGAN_SYSTEMS`,
  `HRA_GROUP_SYSTEMS`, `NAME_SYSTEM_RULES`) are in `scripts/import-hra.mjs`, always with a test.
- `bodyparts3d.sha256`: SHA-256 of the 8 downloaded files. Change it only for a new
  release, together with `sources.md`.
- Body-system rules (`TISSUE_CLASSES`, `ORGAN_ROOTS`, `CLASS_ROOTS`, `SYSTEM_RULES`) and region
  rules (`REGION_NAME_RULES`, `REGION_ANCESTOR_RULES`, `classifyRegion`) in
  `scripts/import-bodyparts3d.mjs`, always with a test. Never edit the generated JSON.

## Commands

```bash
# The real atlas (download first: see the main README)
pnpm assets:bodyparts3d

# The HRA female body (download first: docs/research/human-reference-atlas.md, section 5)
pnpm assets:hra-female

# Placeholder demo chunks (used by tests and as the fallback)
pnpm assets:demo

# Tests
pnpm --filter @helix/asset-pipeline test
```

## Rules

- A model set is `apps/web/public/models/<set>/`, `content/structures/<set>.json` and
  `content/structures/<set>.atlas.json`; structure IDs are unique within a set (CI checks each
  set against its own content file).
- Each mesh node must carry a structure ID (ADR 0008: `FMA:<number>`, `UBERON:<number>` or
  `<set>-<name>` such as `hra-female-<name>` and `demo-<name>`); the script stores it in node extras because three.js strips `:` from node names. One mesh per structure per detail level, and one structure per mesh.
- System and region are worked out automatically; they are drafts. Fix wrong ones by changing
  the rules in `import-bodyparts3d.mjs` (with a test), not by editing the generated JSON.
  A re-import keeps Latin names, descriptions, reviews and extra sources; an approved entry
  whose English name or system changes goes back to draft.
- Every chunk must be 3 MB or less, and every chunk needs both detail levels.
- glTF validation is not yet automated in CI. Last manual run (8 Dec 2026, Khronos glTF
  Validator 2.0.0-dev.3.10 from npm, outside the repo): 0 errors, 0 warnings on the 46
  uncompressed GLBs in `out/` and on the 92 chunks; the validator cannot look inside
  `EXT_meshopt_compression` data, so it reports that as info.
- Record every source in `sources.md` and credits in `licences/CREDITS.md`.
- Never commit `raw/` or `out/`.
