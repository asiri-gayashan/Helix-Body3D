# Helix Body3D

Free, fast 3D anatomy for medical students.

**Status:** Phase 1. The viewer shows the real **BodyParts3D male atlas** (1,659 structures in 12 body systems). Names are drafts until the anatomy expert checks them. The female body (Human Reference Atlas) is next.

## What works today

- **3-step loading:** a preview image shows instantly. A low-detail model you can use loads next, and detail loads in the background, only for visible systems.
- **Renderers:** WebGPU on devices that support it, otherwise WebGL 2. Each is a separate download.
- Real anatomy from BodyParts3D: bones, muscles, vessels, brain and cranial nerves, organs.
- Rotate, zoom, tap to select, search (English or Latin), focus, isolate, fade others, hide, show all.
- Body system toggles, with systems loading only when turned on.
- Status bar showing the renderer, preview time, time until usable, and bytes downloaded.
- Speed budgets checked automatically, plus unit and end-to-end tests.

## Get started (Windows)

1. Install **Node.js 22 LTS** from https://nodejs.org.
2. Install pnpm. In PowerShell:

   ```powershell
   npm install -g pnpm@10
   ```

3. Install and run:

   ```powershell
   cd E:\Project
   pnpm install
   pnpm dev
   ```

4. Open http://localhost:5173.

Optional: add `?renderer=webgl` or `?renderer=webgpu` to the URL to force a renderer, or
`?models=demo` to show the placeholder shapes.

### Build the real 3D atlas

The real 3D files are not in git (they go to a CDN). To build them on your computer:

1. Download BodyParts3D once (about 200 MB) into `asset-pipeline\raw\bodyparts3d`:

   ```powershell
   $ProgressPreference = 'SilentlyContinue'
   $dir  = "E:\Project\asset-pipeline\raw\bodyparts3d"
   New-Item -ItemType Directory -Force $dir | Out-Null
   $base = "https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST"
   "isa_parts_list_e.txt","partof_parts_list_e.txt","isa_inclusion_relation_list.txt","partof_inclusion_relation_list.txt","isa_element_parts.txt","partof_element_parts.txt","partof_BP3D_4.0_obj_99.zip","isa_BP3D_4.0_obj_99.zip" | ForEach-Object { Invoke-WebRequest "$base/$_" -OutFile "$dir\$_" }
   ```

2. Run `pnpm assets:bodyparts3d` (about 30 seconds). It writes the 3D chunks to
   `apps/web/public/models/bodyparts3d/` and the draft names to
   `content/structures/bodyparts3d.json`.

Without the built atlas, the app shows the demo shapes instead.

### Start version control

```powershell
cd E:\Project
git init
git add .
git commit -m "Start Helix Body3D: monorepo, 3D viewer, agents, docs"
```

## Commands

| What                   | Command                                                       |
| ---------------------- | ------------------------------------------------------------- |
| Run the app            | `pnpm dev`                                                    |
| Every check CI runs    | `pnpm check`                                                  |
| Unit tests             | `pnpm test`                                                   |
| Production build       | `pnpm build`                                                  |
| Speed budget check     | `pnpm perf:budget`                                            |
| End-to-end tests       | `pnpm exec playwright install chromium`, then `pnpm test:e2e` |
| Rebuild demo 3D chunks | `pnpm assets:demo`                                            |

## Project structure

```text
apps/web/                 React + Vite app (PWA later)
packages/engine/          three.js viewer: loading, picking, hide/isolate/fade (no React)
packages/content-schema/  schemas and types for content and the 3D manifest
content/                  anatomy names and descriptions (JSON)
asset-pipeline/           raw meshes -> compressed GLB chunks + manifest
tests/perf/               speed budgets
tests/e2e/                Playwright tests
docs/adr/                 decision records
docs/specs/               feature specs
.claude/agents/           the 17 AI agent definitions
CLAUDE.md                 rules every agent follows
```

## Planning docs

- [Competitive research](https://claude.ai/artifact/PQmTeXVnC8d9mgLvkw191p)
- [AI agent team plan](https://claude.ai/artifact/3KkwNjiTVBewb5JjCThy7T)
- [Tech stack, structure and Claude models](https://claude.ai/artifact/TAXrcreYxvZ5tnpcDVvAam)

## Credits

- **BodyParts3D**, © The Database Center for Life Science, licensed under CC Attribution 4.0
  International. Modified: converted, split into chunks, simplified and compressed.
- Human Reference Atlas 3D Reference Objects (HuBMAP), CC BY 4.0: planned for the female body.

See `asset-pipeline/sources.md`.
