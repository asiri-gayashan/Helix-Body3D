# 0001. One repository with pnpm workspaces and Turborepo

- Status: Accepted
- Date: 2026-12-03
- Deciders: Solution Architect, Product Owner

## Context

Helix Body3D will ship to the web first, then as an offline app, a PC app (Tauri), tablet and iPad versions, and AR. All of them share the same 3D engine, content and asset manifest. The agents work in parallel and need clear package boundaries.

## Options

1. **One repository, pnpm workspaces + Turborepo.** Shared code in packages; one pull request can change engine and app together; cached builds.
2. Separate repositories per app. Clean ownership, but every shared change needs coordinated releases.
3. One repository with Nx. Powerful, but more configuration than this team needs now.

## Decision

Option 1. Layout:

- `apps/web`: React + Vite app.
- `packages/engine`: framework-free three.js viewer, so every future app (web, Tauri, AR) reuses it. Lint blocks React imports here.
- `packages/content-schema`: Zod schemas for content and the 3D manifest.
- `asset-pipeline`: offline tools that build 3D chunks.
- `content`: anatomy text as reviewed JSON.

## Consequences

- One `pnpm check` runs every gate locally and in CI.
- Packages are built to `dist/` before apps type-check and build (`turbo` handles the order). In dev, Vite reads package source directly so engine edits reload instantly.
- Not created yet, planned in the stack doc: `packages/ui`, `packages/engine-workers`, `apps/desktop`, `services/api`. They are added when the first feature needs them.
