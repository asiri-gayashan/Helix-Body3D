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

Other sources (Human Reference Atlas) will get their own importer, or Blender scripts
(`blender/`) where cleanup is needed, and end in the same `build-chunks.mjs` step.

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
- `bodyparts3d.sha256`: SHA-256 of the 8 downloaded files. Change it only for a new
  release, together with `sources.md`.
- Body-system rules (`TISSUE_CLASSES`, `ORGAN_ROOTS`, `CLASS_ROOTS`, `SYSTEM_RULES`) and region
  rules (`REGION_NAME_RULES`, `REGION_ANCESTOR_RULES`, `classifyRegion`) in
  `scripts/import-bodyparts3d.mjs`, always with a test. Never edit the generated JSON.

## Commands

```bash
# The real atlas (download first: see the main README)
pnpm assets:bodyparts3d

# Placeholder demo chunks (used by tests and as the fallback)
pnpm assets:demo

# Tests
pnpm --filter @helix/asset-pipeline test
```

## Rules

- Each mesh node must carry a structure ID (`FMA:<number>` or `demo-<name>`); the script stores it in node extras because three.js strips `:` from node names. One mesh per structure per detail level, and one structure per mesh.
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
