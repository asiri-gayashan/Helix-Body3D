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

- `structures/bodyparts3d.json`: 1,642 structures of the BodyParts3D male atlas. **Generated**
  by `pnpm assets:bodyparts3d` (English names from BodyParts3D; system and region worked out by
  the importer), then **merged** with the file already here. Per ID a re-import keeps
  `names.la`, `description`, `review` and any extra `sources`. For the English name, system and
  region:
  - a correction in `asset-pipeline/bodyparts3d-overrides.json` (`en`, `system`, `region`) wins;
    this is the preferred way to correct them;
  - a value a person changed directly in this file is kept (the importer compares it with what
    it generated last time, recorded in `asset-pipeline/bodyparts3d-last-import.json`);
  - otherwise the importer's value is used.

  If the final English name, system or region of an approved entry changes, it goes back to
  `draft`. The system and region kept here also decide which 3D chunk a structure is in. The
  import stops rather than drop an entry with reviewed work (Latin name, description or
  approval), unless the overrides file says `dropReviewedContent` for it. Every change is listed
  in `asset-pipeline/reports/bodyparts3d-changes.md` (written only when an import changes
  something); the rule behind every system and region is in
  `asset-pipeline/reports/bodyparts3d-decided-by.md`.

- `structures/bodyparts3d.atlas.json`: **generated**, hash-free index of the built atlas (the
  chunks themselves are not in git): per chunk its system, region, structure count and sizes in
  KB; per structure ID its chunk; and `aliases`, IDs that share another structure's mesh
  (decided in `asset-pipeline/bodyparts3d-overrides.json`). Aliases are only recorded: the app
  does not resolve them yet, so an alias name such as "celiac trunk" is not searchable and an
  alias ID does not open anything (follow-up for the Frontend Engineer: search synonyms). CI
  checks both directions: every indexed structure has an entry here with the same system and
  region, every entry here is in the index, aliases have no entry, and the default-visible
  systems stay within the speed budget. It is not a structure file.
- `structures/demo.json`: the placeholder shapes in `apps/web/public/models/demo/`, used by
  tests and when the real atlas has not been built. Not anatomy.
- `systems.json`: the 12 body systems, their colours and which show by default.
