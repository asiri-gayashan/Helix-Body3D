# Phase 1 spec: the 3D viewer

- Owner: Product Manager. Reviewers: Solution Architect, UI/UX Designer, QA.
- Status: In progress. The viewer shows the real BodyParts3D male atlas (drafts); the female body is next.

## Goal

A medical student opens a link on a mid-range Android phone and can rotate, zoom and tap real 3D anatomy within 2 seconds, for free, with no sign-up.

## User stories and acceptance criteria

### 1. Fast first view

As a student on a slow phone, I see something immediately, so I know the app is working.

- [x] An outline of the body shows within 0.5 s (mark `preview-visible`), before any JavaScript runs.
- [ ] The whole low-detail default view (every default-visible system, mark `model-lod0-complete`) is on screen and can be rotated, zoomed and tapped within 2 s on normal 4G (9 Mbps, 60 ms, CPU 4x slower, 412x860). Slow 4G (1.6 Mbps, 150 ms) is tracked, not a gate. `model-interactive` (first chunk) is also recorded. Emulated, 412 px, CPU 4x slower, median of 3, real atlas: fast 4G (9 Mbps, 60 ms) interactive 1.4 s, full view 2.4 s; slow 4G (1.6 Mbps, 150 ms) interactive 2.7 s, full view 6.7 s.
- [x] Detail loads in the background and swaps in without losing my selection or hidden parts.
- [x] Detail does not download when Save-Data is on.
- [ ] Measured on a real mid-range Android phone over 4G, median of 5 runs, recorded in `tests/perf/`.

### 2. Body systems

As a student, I turn body systems on and off, so I study one system at a time.

- [x] Skeletal shows by default; other systems load only when switched on.
- [x] All 12 systems available with real anatomy (BodyParts3D, 1,659 structures).
- [ ] Fill BodyParts3D gaps (heart wall, lungs, spinal cord, thyroid, lymph nodes): see `asset-pipeline/sources.md`.
- [x] Male / female switch (`?body=female`; the female body is an incomplete HRA set, labelled in the app, with its own default systems and see-through skin).
- [ ] Complete female body (skull, ribs, arm, hand and foot bones, stomach, most muscles are missing from the source).

### 3. Find and inspect a structure

As a student, I search or tap a part and learn what it is.

- [x] Search by English name, and by Latin name where one exists (the BodyParts3D draft has none yet); results show the system.
- [x] Tap a part to select it; the info panel shows the English name, the Latin name and description when available, system and region.
- [x] Focus, isolate, fade others, hide and show all.
- [x] Unreviewed content is clearly marked as draft.
- [ ] Every shipped structure approved by the anatomy expert.

### 4. Works everywhere

- [x] WebGPU where available, otherwise WebGL 2; each downloaded only when needed.
- [x] Phone and desktop layouts (view controls adapt to the size of the 3D view; checked in e2e at 390x844, 830x700, 844x390 and 1600x900).
- [ ] Keyboard and screen-reader pass (WCAG 2.2 AA audit by the UI/UX Designer).
- [ ] Installable and usable offline for content already viewed (PWA, service worker).

### 5. View controls

As a student (or someone who cannot use a mouse or touch drag), I rotate, move, zoom and reset the view with buttons or the keyboard.

- [x] Buttons over the 3D view: Rotate (4 arrows), Move (4 arrows), Zoom in/out, Reset view, and a Keyboard shortcuts button.
- [x] Shortcuts: arrows rotate, Shift+arrows move, `+`/`=` and `-` zoom, `R` or `Home` reset, `?` shows the list, `Esc` closes it. Holding a key repeats.
- [x] Every button has an accessible name, a tooltip with its shortcut, `aria-keyshortcuts`, a visible focus ring and is at least 44 x 44 px on touch screens.
- [x] Shortcuts work only while the 3D view has focus (WCAG 2.1.4), never while typing in a field, and never override `Ctrl`/`Cmd`/`Alt` browser shortcuts.
- [x] Moves are short (180 ms) and smooth, repeat presses continue smoothly, and the view changes instantly when the user prefers reduced motion.
- [x] Reset returns exactly to the start view; zoom stays within the distance limits; rotate respects the polar limits.
- [x] Compact layout (touch screens, or a 3D view narrower than 720 px): one row of 44 px buttons (rotate left/right, zoom in/out, reset, More); a More sheet holds rotate up/down, move and shortcuts. The shortcuts list is a bottom sheet and shows touch gestures on touch screens.
- [x] Rotate buttons are tinted, Move buttons are neutral; the shortcuts list says arrows turn the model like dragging it.
- [x] Shortcuts list is a non-modal dialog: focus moves in on open and back to its button on close.
- [ ] UI/UX Designer review (visual design, copy, WCAG 2.2 AA audit).

### 6. Credits

- [x] 3D data credits visible in the app (info panel, from the asset manifest), with a Licence link for CC BY 4.0 sources.
- [ ] Credits wording final (the asset pipeline is still changing the source text).

### 7. Honest loading

- [x] Placeholder shapes show a banner ("Showing placeholder shapes, not real anatomy") and are used instead of a missing atlas only in dev or CI builds (`VITE_DEMO_FALLBACK=true`). A production build shows an error with a Retry button.
- [x] While names load the panel says "Loading names…"; if they fail or an ID has no name it says "No name available".

## Out of scope for Phase 1

Accounts, quizzes, notes, AR, the PC app, tablet-specific layouts. These come after the beta.

## Definition of done

The 7 quality gates in `CLAUDE.md`.
