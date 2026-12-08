# Asset pipeline

Turns raw anatomy meshes into small, compressed, versioned GLB chunks plus `manifest.json` (see ADR 0003).

## Flow

```text
BodyParts3D download                                 raw/bodyparts3d/        (not in git)
  -> scripts/import-bodyparts3d.mjs (no Blender needed):
       read element OBJs and their FMA concept, join parts of the same structure,
       join duplicate vertices, find the body system (IS-A / PART-OF trees + name rules),
       rotate to Y-up facing +Z in metres, find the region from position,
       group by system x region (split above 350k triangles)
  -> out/bodyparts3d-glb/<system>__<region>[__<part>].glb  (not in git)
     content/structures/bodyparts3d.json (draft names, in git)
  -> scripts/build-chunks.mjs: dedup, weld, prune, simplify (low detail), meshopt
  -> apps/web/public/models/bodyparts3d/: hashed chunks + manifest.json (not in git)
  -> upload to the CDN
```

Other sources (Human Reference Atlas) will get their own importer, or Blender scripts
(`blender/`) where cleanup is needed, and end in the same `build-chunks.mjs` step.

### Current BodyParts3D output

|                    |                                                                         |
| ------------------ | ----------------------------------------------------------------------- |
| Structures         | 1,659 in 12 systems, 46 groups, 92 chunks                               |
| Low detail (lod 0) | 10% of triangles, shape error ≤ 2%; skeleton 666 KB, all systems 5.2 MB |
| Detailed (lod 1)   | all systems 30 MB; largest chunk 1.6 MB                                 |
| Run time           | about 30 s                                                              |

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

- Each mesh node must carry a structure ID (`FMA:<number>` or `demo-<name>`); the script stores it in node extras because three.js strips `:` from node names. One mesh per structure per detail level.
- System and region are worked out automatically; they are drafts. Fix wrong ones by changing
  the rules in `import-bodyparts3d.mjs` (with a test), not by editing the generated JSON.
- Every chunk must be 3 MB or less, and every chunk needs both detail levels.
- Validate output with the Khronos glTF Validator: zero errors.
- Record every source in `sources.md` and credits in `licences/CREDITS.md`.
- Never commit `raw/` or `out/`.
