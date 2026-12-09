# Decision records

Each file records one significant decision: the context, the options compared, what was chosen and the consequences. Change a decision by writing a new record that replaces the old one; never edit history.

| #                                               | Decision                                                       | Status                                              |
| ----------------------------------------------- | -------------------------------------------------------------- | --------------------------------------------------- |
| [0001](0001-monorepo-pnpm-turborepo.md)         | One repository with pnpm workspaces and Turborepo              | Accepted                                            |
| [0002](0002-threejs-with-dynamic-renderer.md)   | three.js engine; WebGPU or WebGL 2 loaded on demand            | Accepted                                            |
| [0003](0003-progressive-loading-and-budgets.md) | 3-step progressive loading with hard speed budgets             | Accepted (loading order in step 2 replaced by 0007) |
| [0004](0004-static-cdn-first.md)                | Static files on a CDN first; backend later                     | Accepted                                            |
| [0005](0005-3d-data-sources-and-licences.md)    | BodyParts3D and Human Reference Atlas as 3D sources            | Accepted                                            |
| [0006](0006-claude-models-for-agents.md)        | Claude models for the agent team                               | Accepted                                            |
| [0007](0007-load-time-target.md)                | Load-time target: full low-detail view within 2 s on normal 4G | Accepted                                            |
| [0008](0008-structure-ids.md)                   | Structure IDs: FMA, UBERON and set-scoped IDs                  | Accepted                                            |

Template: copy `0000-template.md`.
