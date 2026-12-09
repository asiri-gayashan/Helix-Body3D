# 0007. Load-time target: the full low-detail view within 2 s on normal 4G

- Status: Accepted
- Date: 2026-12-09
- Deciders: Product Owner, Performance Engineer, 3D Rendering Engineer

## Context

ADR 0003 promises "a low-detail 3D model the student can rotate and tap within 2 s on a mid-range Android phone over 4G", but did not say which network, which device or which moment counts. The first chunk on screen (`model-interactive`) can be a few pelvis bones, which is not a usable body. Without a fixed profile and method, numbers from different machines and scripts could not be compared (we had 2.31 s and 2.8 s for the same build).

On 8 December 2026 the Product Owner decided what "usable within 2 seconds" means.

## Decision

**Target:** the whole low-detail default view, that is every low-detail (lod 0) chunk of every default-visible system on screen, within **2,000 ms**. In code this is the `model-lod0-complete` performance mark; the status bar shows it as "Full view".

**Reference profiles** (emulated in Chrome through the DevTools Protocol, 412 × 860 viewport, device pixel ratio 2, touch, empty cache):

| Profile              | Download | Upload   | Latency | CPU       | Role                    |
| -------------------- | -------- | -------- | ------- | --------- | ----------------------- |
| Normal 4G (the gate) | 9 Mbps   | 9 Mbps   | 60 ms   | 4× slower | Must pass: median ≤ 2 s |
| Slow 4G (tracked)    | 1.6 Mbps | 750 kbps | 150 ms  | 4× slower | Reported, not a gate    |

**How it is measured:** `pnpm perf:load` (`tests/perf/load-time.mjs`) after `pnpm build`.

- It serves `apps/web/dist` the way the CDN will (ADR 0004): Brotli for HTML, JavaScript, CSS and JSON; `.glb` chunks uncompressed; long caching for hashed files; HTTP/1.1. `vite preview` sends everything uncompressed (about 1 MB more JavaScript and JSON than a visitor downloads), so it is available with `--server vite` but is not the reference. `--url` measures any deployed copy.
- Chrome with `--enable-unsafe-swiftshader --use-angle=swiftshader` (software WebGL, so the WebGL renderer path is what is measured). Network: `Network.emulateNetworkConditions`; CPU: `Emulation.setCPUThrottlingRate`.
- One warm-up run (not counted), then 5 runs per profile (`--runs` to change). It reports median, p75, min and max of `preview-visible`, `model-interactive` and `model-lod0-complete`, plus request count and bytes; `--waterfall` prints the requests and chunk decode times of one run.
- It fails (exit 1) when the normal-4G **median** of `model-lod0-complete` is over `budgets.timing.modelInteractiveMs` (2,000 ms).
- Caveats: the emulation adds no DNS, TCP or TLS set-up for the first connection, so on a real first visit expect about 120–180 ms more (optimistic); it uses HTTP/1.1 with at most 6 connections per host, where the CDN will use HTTP/2 or HTTP/3 (pessimistic for many parallel chunks); and swiftshader on a desktop CPU is not a phone GPU. The numbers compare builds; they do not replace a real-device measurement, which is still required for loading changes (quality gate 4).
- Never measure in `pnpm dev`: sources are unbundled and uncompressed, and React StrictMode creates the viewer twice there, so the chunks download twice.
- Measure on an otherwise idle machine (load average under 1). The script warns above 1.5. Compare before and after on the same machine, back to back (`--dist` serves another build for A/B runs).

**Not in CI.** CI runners have unknown, shared CPUs and no GPU, so their timings say little about phones; a gate there would be noisy and would teach people to ignore it. CI keeps checking sizes (`pnpm perf:budget`) on every change; the e2e test checks the full-view time only with `STRICT_TIMING=1`. `pnpm perf:load` is run by the Performance Engineer (or the author) for every change that touches loading or rendering, and its numbers go in the handoff note. Real-device checks on a mid-range Android phone stay part of quality gate 4.

**When it fails:**

1. A change that pushes the normal-4G median over 2,000 ms is a bug (CLAUDE.md golden rule 2): it is not merged, or it is reverted, until it is fixed.
2. A rise of more than 10 % in either profile, even under the limit, needs a reason in the handoff note and the Performance Engineer's agreement.
3. The 2,000 ms limit changes only through a new decision record approved by the Product Owner.

**Loading order this target led to** (measured, see below). This replaces the "2 at a time" rule in ADR 0003, step 2:

- The app starts the manifest and every default-view lod 0 chunk download as its JavaScript starts (`apps/web/src/start-downloads.ts`, `prefetchDefaultView` in the engine), before React renders; the viewer picks the downloads up.
- An inline script in index.html (written at build time by `apps/web/vite.config.ts`) starts the manifest download of the model set being opened (`?models=demo` aware, replacing the fixed atlas preload) and the renderer chunk download (`modulepreload`) while the app's JavaScript downloads. It makes the same WebGPU check as the engine, so a device still downloads one renderer only (ADR 0002). Dropping the manifest preload cost 65 ms (normal 4G) and 280 ms (slow 4G) in an A/B run, so it stays.
- The viewer no longer waits for the renderer before it fetches the manifest and chunks; it decodes chunks while the renderer starts.
- Low-detail chunks load as a pool of up to 8 at once, smallest first, refilled from a fresh plan; detailed chunks still load one at a time in idle time.

## Options

Measured with `pnpm perf:load`, normal 4G, median full view; each step is the change alone on top of the previous kept step (same machine, one session on 9 December; ±80 ms run-to-run noise). The step numbers come from that session; the before → after figures under Consequences come from a separate A/B session, so the two "before" values differ (2,154 vs 1,954 ms).

| Change                                                                   | Full view          | Kept? |
| ------------------------------------------------------------------------ | ------------------ | ----- |
| Before (2 chunks at a time, after the renderer), step session            | 2,154 ms           |       |
| Load all default lod 0 chunks at once                                    | 1,672 ms (−480)    | Yes   |
| Download and decode chunks while the renderer starts                     | 1,520 ms (−150)    | Yes   |
| Start chunk downloads as the JavaScript starts, renderer `modulepreload` | ~1,390 ms (−130)   | Yes   |
| Also preload the chunks from index.html                                  | 1,403 ms (no gain) | No    |
| Hold chunks back until the renderer has loaded                           | +200 ms            | No    |
| Load names and descriptions only after the full view                     | no gain            | No    |
| Skeleton lod 0 at 7 % of triangles instead of 10 %                       | −74 KB (−11 %)     | No    |
| Serve `.glb` with Brotli (CDN setting, not yet possible)                 | 1,057 ms (−320)    | Next  |

The `modulepreload` matters for the first chunk rather than the full view: without it, the renderer shared the connection with six chunks and slow-4G `model-interactive` went from 2.3 s to 4.5 s.

## Consequences

- Before → after (10 runs each, A/B back to back): normal 4G full view 1,954 → 1,380 ms median (p75 1,994 → 1,466 ms); first chunk 1,036 → 886 ms. Slow 4G full view 5,992 → 5,198 ms; first chunk 2,290 → 1,942 ms. Same bytes and requests.
- Slow 4G is limited by bytes: about 873 KB (643 KB of skeleton chunks) at 200 KB/s is 4.4 s before any work. Getting it near 2 s needs fewer bytes: serving `.glb` with Brotli or gzip from the CDN (measured 5.2 → 3.4 s; meshopt data halves under Brotli), then fewer lod 0 triangles for the first view, or a smaller first view (for example the axial skeleton first, limbs after).
- When the CDN is chosen (ADR 0004), it must serve `.glb` and `manifest.json` compressed (precompressed `.br`/`.gz` files are fine). The deploy record should say how; `pnpm perf:load --compress-models` shows the expected effect.
- The measured path is WebGL. WebGPU devices download a larger renderer chunk (163.5 KB vs 81.7 KB gzip) and need their own device measurement.
- The renderer `modulepreload` script in `apps/web/vite.config.ts` must stay in step with `loadRendererCode` in `packages/engine/src/renderer.ts`.
