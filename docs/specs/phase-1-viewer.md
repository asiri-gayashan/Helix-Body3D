# Phase 1 spec: the 3D viewer

- Owner: Product Manager. Reviewers: Solution Architect, UI/UX Designer, QA.
- Status: In progress. The viewer shows the real BodyParts3D male atlas (drafts); the female body is next.

## Goal

A medical student opens a link on a mid-range Android phone and can rotate, zoom and tap real 3D anatomy within 2 seconds, for free, with no sign-up.

## User stories and acceptance criteria

### 1. Fast first view

As a student on a slow phone, I see something immediately, so I know the app is working.

- [x] An outline of the body shows within 0.5 s (mark `preview-visible`), before any JavaScript runs.
- [x] A low-detail model can be rotated, zoomed and tapped within 2 s (mark `model-interactive`).
- [x] Detail loads in the background and swaps in without losing my selection or hidden parts.
- [x] Detail does not download when Save-Data is on.
- [ ] Measured on a real mid-range Android phone over 4G, median of 5 runs, recorded in `tests/perf/`.
      Emulated so far (412 px screen, 4x slower CPU, real atlas): usable in 1.1 s on fast 4G
      (9 Mbps) and 2.5 s on slow 4G (1.6 Mbps).

### 2. Body systems

As a student, I turn body systems on and off, so I study one system at a time.

- [x] Skeletal shows by default; other systems load only when switched on.
- [x] All 12 systems available with real anatomy (BodyParts3D, 1,659 structures).
- [ ] Fill BodyParts3D gaps (heart wall, lungs, spinal cord, thyroid, lymph nodes): see `asset-pipeline/sources.md`.
- [ ] Male / female switch.

### 3. Find and inspect a structure

As a student, I search or tap a part and learn what it is.

- [x] Search in English or Latin; results show the system.
- [x] Tap a part to select it; the info panel shows English and Latin names, system, region and description.
- [x] Focus, isolate, fade others, hide and show all.
- [x] Unreviewed content is clearly marked as draft.
- [ ] Every shipped structure approved by the anatomy expert.

### 4. Works everywhere

- [x] WebGPU where available, otherwise WebGL 2; each downloaded only when needed.
- [x] Phone (390 px) and desktop layouts.
- [ ] Keyboard and screen-reader pass (WCAG 2.2 AA audit by the UI/UX Designer).
- [ ] Installable and usable offline for content already viewed (PWA, service worker).

### 5. Credits

- [x] 3D data credits visible in the app (info panel, from the asset manifest).

## Out of scope for Phase 1

Accounts, quizzes, notes, AR, the PC app, tablet-specific layouts. These come after the beta.

## Definition of done

The 7 quality gates in `CLAUDE.md`.
