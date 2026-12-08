# Anatomy content

Names, descriptions and quiz content live here as JSON. Every file is checked against
`@helix/content-schema` in tests, and every 3D structure must have an entry here.

## Rules

- **Structure IDs:** `FMA:<number>` for real anatomy (matches BodyParts3D), `demo-<name>` for placeholders.
- **Agents only write drafts.** `review.status` stays `"draft"` until the human anatomy expert approves it.
- **Every fact needs a source** (`sources` array) before it can be approved.
- **Names:** English plus Latin, following Terminologia Anatomica 2. Latin names and
  descriptions may be missing in drafts; they are required before release (`releaseBlockers`).

## Files

- `structures/bodyparts3d.json`: 1,659 structures of the BodyParts3D male atlas. **Generated**
  by `pnpm assets:bodyparts3d` (English names from BodyParts3D; system and region worked out by
  the importer). All drafts. When the content agent adds Latin names and descriptions, move
  that work into the importer's input or a separate file so a re-import does not overwrite it.
- `structures/demo.json`: the placeholder shapes in `apps/web/public/models/demo/`, used by
  tests and when the real atlas has not been built. Not anatomy.
- `systems.json`: the 12 body systems, their colours and which show by default.
