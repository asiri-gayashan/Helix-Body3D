# Helix Body3D: rules for every agent

Helix Body3D is a free 3D anatomy app for medical students. It starts as a web app and later adds an offline app, a PC app (Tauri), tablet and iPad versions, and AR.

**Loading speed is the top priority.** Target: a preview image within 0.5 s, and the whole low-detail default view on screen within 2 s (median, normal 4G: 9 Mbps, 60 ms, CPU 4× slower; ADR 0007), on a mid-range Android phone.

## Commands

| Task                       | Command                                                        |
| -------------------------- | -------------------------------------------------------------- |
| Install                    | `pnpm install`                                                 |
| Run the app                | `pnpm dev` (http://localhost:5173)                             |
| All checks (what CI runs)  | `pnpm check`                                                   |
| Lint / types / unit tests  | `pnpm lint` · `pnpm typecheck` · `pnpm test`                   |
| Production build           | `pnpm build`                                                   |
| Speed budget check         | `pnpm perf:budget` (after `pnpm build`)                        |
| Load-time check (ADR 0007) | `pnpm perf:load` (after `pnpm build`; idle machine, not in CI) |
| End-to-end tests           | `pnpm test:e2e` (after `pnpm build`)                           |
| Rebuild demo 3D chunks     | `pnpm assets:demo`                                             |

## Where things live

- `apps/web/`: React + Vite app (UI only; talks to the engine through its `Viewer` interface).
- `packages/engine/`: framework-free three.js viewer: progressive loading, picking, hide/isolate/fade. **Never import React here** (lint enforces it).
- `packages/content-schema/`: Zod schemas and types for content and the 3D asset manifest.
- `content/`: anatomy names, descriptions, systems (JSON, reviewed like code).
- `asset-pipeline/`: scripts that turn raw meshes into compressed GLB chunks and `manifest.json`.
- `tests/perf/`: speed budgets. `tests/e2e/`: Playwright tests.
- `docs/adr/`: decision records. **Read them before changing architecture.** `docs/specs/`: feature specs.
- `.claude/agents/`: the 17 agent definitions.

## Golden rules

1. **No agent approves its own work.** Every change has a builder and a different reviewer.
2. **Speed budgets are hard limits.** A slower build is a bug. Budgets change only through a decision record.
3. **Medical content is draft until a human expert approves it.** Agents only write `review.status: "draft"`.
4. **Licences:** only CC BY, CC BY-SA, CC0 or public-domain assets. Never NC or ND. Record every source.
5. **Raw and built 3D data never go into git.** Demo chunks in `apps/web/public/models/demo/` are the only exception.
6. **Small changes**, each with tests and a handoff note.
7. **Ask, don't guess.** Unsure agents ask the project-manager agent, which escalates to the Product Owner.

## Definition of done (the 7 quality gates)

1. Ready to build: user story, acceptance criteria and design approved by the Product Owner.
2. Code review passed (a different agent).
3. Tests pass: unit, end-to-end and visual.
4. Speed budget passes (`pnpm perf:budget`, plus `pnpm perf:load` and device measurements for loading changes).
5. Anatomy accuracy signed off by the human expert (for content changes).
6. Security and licences checked; credits present in the app.
7. Release approved by the Product Owner; staged rollout with a tested rollback.

## Models

Opus agents do the hardest work and all reviews; Sonnet agents do high-volume building and testing. Claude Fable 5.2 is used only when the project-manager approves an escalation. See `docs/adr/0006-claude-models-for-agents.md`.

## Coding conventions

- TypeScript strict mode. No `any` without a comment explaining why.
- ESM everywhere. Prettier formatting, ESLint clean.
- Structure IDs: `FMA:<number>` for real anatomy, `demo-<name>` for placeholders.
- Public functions and interfaces get a short doc comment that says why, not just what.
