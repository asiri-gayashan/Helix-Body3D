# 0008. Structure IDs: FMA, UBERON and set-scoped IDs

- Status: Accepted
- Date: 2026-12-09
- Deciders: Product Owner, Solution Architect, 3D Asset Pipeline

## Context

Every tappable mesh carries a structure ID that joins it to its content entry. Until now the
schema allowed only `FMA:<number>` (real anatomy) and `demo-<name>` (placeholders), which fits
BodyParts3D. The Human Reference Atlas (HRA) united female body (ADR 0005) maps its 956 mesh
nodes through `crosswalk.csv` to FMA (313 nodes), UBERON only (429) or nothing (214, most of them
Allen atlas brain regions). With FMA only, 66% of the female body could not be shown, including
the skin, brain, heart chambers, kidneys, liver and vertebrae. A few UBERON IDs are tissue
types shared by different parts (for example "compact bone tissue" for both ilia), and a few
are shared by mistake (one artery's ID on a vein).

## Options

1. FMA only, with an expert-reviewed UBERON to FMA mapping first: keeps one vocabulary, but
   blocks the female body until about 430 mappings are reviewed. UBERON cross-references exactly
   one FMA ID for 407 of the 429 UBERON-only nodes, but each needs checking.
2. Accept UBERON IDs and set-scoped IDs now; map to FMA later where an expert confirms it:
   shows the whole female body now; two vocabularies in content.

## Decision

Option 2. Allowed structure IDs:

| Form              | Use                                                                                                                                                                                                                                                |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FMA:<number>`    | Preferred whenever the source gives an FMA ID (leading zeros dropped).                                                                                                                                                                             |
| `UBERON:<number>` | When the source gives a UBERON ID and no FMA ID.                                                                                                                                                                                                   |
| `<set>-<name>`    | Scoped to one model set, for a part with no ID, a tissue ID shared by several parts, or an ID that the source gives to different parts. Lower-case words joined by hyphens. Prefixes today: `hra-female-`, and `demo-` for the placeholder shapes. |

- IDs are unique within a model set (`content/structures/<set>.json`). Two sets may use the same
  ID (the BodyParts3D male and the HRA female both have FMA:24475, the left femur); the app loads
  one set at a time.
- Nodes that share one ontology ID are joined into one structure only when they are the same
  part (split pieces, or the left and right halves of a part the ontology names once).
- A later expert-reviewed mapping replaces UBERON or set-scoped IDs with FMA IDs through the
  overrides file (`hra-female-overrides.json`: `nodes["<node>"].id`). A content entry whose ID
  changes carries its reviewed text over by hand.
- A new set prefix is added to `MODEL_SET_ID_PREFIXES` in `packages/content-schema/src/structure.ts`.

## Consequences

- The whole HRA female body can ship now; it remains an incomplete body (no skull, ribs, arm
  or foot bones, stomach and most muscles) and is labelled so in the app.
- Content and search must not assume FMA IDs: code that parses the number out of an ID must
  handle UBERON and set-scoped IDs.
- The same anatomy can have different IDs in the male (FMA) and female (UBERON) sets until the
  mapping is done; features that link the two sets need that mapping.
- Every tool that checks IDs uses `StructureIdSchema` from `@helix/content-schema`, so the forms
  stay defined in one place.
