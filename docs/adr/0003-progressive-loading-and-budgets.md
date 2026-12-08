# 0003. 3-step progressive loading with hard speed budgets

- Status: Accepted
- Date: 2026-12-03
- Deciders: Product Owner, Performance Engineer, 3D Rendering Engineer

## Context

Slow loading is the biggest complaint about existing 3D anatomy apps, especially on phones and slow networks. The Product Owner set loading latency as the most important requirement.

## Decision

Load in three steps:

| Step               | Target     | What happens                                                                                                                                                                         |
| ------------------ | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1. Instant preview | 0 to 0.5 s | An inline SVG body outline in `index.html` paints with the first HTML response. No JavaScript or download needed. Mark: `preview-visible`.                                           |
| 2. Usable model    | 0.5 to 2 s | Low-detail (LOD 0) chunks for visible systems only, 2 at a time, smallest first. The student can rotate, zoom and tap as soon as the first chunk renders. Mark: `model-interactive`. |
| 3. Full detail     | Background | Detailed (LOD 1) chunks load in idle time and replace low-detail ones while keeping selection and visibility. Skipped when Save-Data is on.                                          |

Supporting rules:

- 3D data is split by body system and region, so hidden systems are never downloaded.
- Meshes use meshopt compression and quantisation. File names contain a content hash, so they can be cached forever.
- The scene renders only when something changes, which saves battery.
- A status bar shows the renderer, timings and bytes downloaded, so everyone sees regressions.

Hard budgets (`tests/perf/budgets.json`, checked by `pnpm perf:budget` in CI):

| Item                          | Budget                                     |
| ----------------------------- | ------------------------------------------ |
| JS entry (gzip)               | 180 KB                                     |
| WebGL / WebGPU renderer chunk | 100 KB / 190 KB                            |
| WebGL / WebGPU path total     | 280 KB / 360 KB                            |
| Any 3D chunk                  | 3 MB                                       |
| Default low-detail 3D total   | 1 MB                                       |
| Preview / usable model        | 0.5 s / 2 s on a mid-range Android over 4G |

## Consequences

- A slower build fails CI. Raising a budget needs a new decision record approved by the Product Owner.
- The asset pipeline must produce both detail levels for every chunk (`checkLodPairs`).
- Timing budgets are checked strictly only on representative hardware (`STRICT_TIMING=1`); CI checks sizes on every change.
- Next steps: Draco/KTX2 only if measurements justify them; a service worker for repeat visits (Phase 1 PWA work).
