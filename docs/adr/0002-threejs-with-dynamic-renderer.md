# 0002. three.js engine; WebGPU or WebGL 2 loaded on demand

- Status: Accepted
- Date: 2026-12-03
- Deciders: Solution Architect, 3D Rendering Engineer, Performance Engineer

## Context

The viewer must load fast on low-end Android phones and look good on desktops. WebGPU is faster where supported, but not every student's device has it. Loading speed is the top priority, so the renderer's own download size matters.

## Options

1. **three.js, choosing the renderer at runtime and downloading only that one.**
2. three.js with the WebGPU build for everyone (its WebGL 2 fallback is built in).
3. Babylon.js: full-featured, but a larger download.
4. A custom WebGL engine: smallest, but far more work and risk.

Measured on the first build (gzip):

| Setup                           | Download                 |
| ------------------------------- | ------------------------ |
| WebGL-only bundle               | 172 KB                   |
| WebGPU build bundle             | 265 KB                   |
| Chosen: app entry               | 156.5 KB                 |
| Chosen: + WebGL renderer chunk  | +81.7 KB (238 KB total)  |
| Chosen: + WebGPU renderer chunk | +163.5 KB (320 KB total) |

## Decision

Option 1. `packages/engine/src/renderer.ts` checks `navigator.gpu.requestAdapter()`. If it succeeds it imports `three/webgpu`, otherwise `three`. Each is a separate file, so devices without WebGPU never download it. Override with `?renderer=webgl` or `?renderer=webgpu`.

## Consequences

- WebGL devices (most low-end phones) download about 80 KB less than option 2.
- Materials must work on both renderers; test both in CI and on devices.
- Budgets in `tests/perf/budgets.json` cap each renderer chunk and each path total.
