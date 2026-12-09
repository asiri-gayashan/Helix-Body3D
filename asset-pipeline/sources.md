# 3D data sources

Record every dataset before using it: name, version, download date, URL, licence, and what we use it for.

| Source                                                                                              | Version / date downloaded | Licence                                                         | Used for                                                                               | Status          |
| --------------------------------------------------------------------------------------------------- | ------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------- | --------------- |
| BodyParts3D (DBCLS)                                                                                 | Release 4.0 / 8 Dec 2026  | CC BY 4.0 (licence page updated 27 Feb 2025)                    | Male body (1,642 structures), structure IDs (FMA)                                      | In use          |
| Human Reference Atlas 3D Reference Objects, united female v1.10 and ASCT+B crosswalk v1.10 (HuBMAP) | HRA v2.5 / 2026-12-08     | CC BY 4.0 (confirmed; checked in metadata.yaml on every import) | Female body, own model set `hra-female` (291 structures with FMA IDs; incomplete body) | In use          |
| Z-Anatomy                                                                                           | to fill in                | CC BY-SA 4.0                                                    | Only if needed; share-alike applies                                                    | Not planned yet |
| Helix demo shapes (`scripts/make-demo-assets.mjs`)                                                  | generated                 | Our own                                                         | Placeholders for building and testing                                                  | In use          |

### BodyParts3D files

`isa_BP3D_4.0_obj_99.zip`, `partof_BP3D_4.0_obj_99.zip` and the six text files (parts lists,
inclusion relation lists, element parts), from
https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/, downloaded 8 Dec 2026. Their
SHA-256 sums are in `bodyparts3d.sha256`; the import stops if a file differs. The IS-A archive
holds 2,234 element meshes, including all 1,258 PART-OF meshes (identical files), so the import
reads only the IS-A archive. Both archives passed `unzip -t`.

Counts after import: 2,234 element meshes, 1,658 concepts with a mesh, 1,642 structures in the
app (14 duplicate meshes removed inside structures; 13 structures that share a mesh with another
removed or aliased; 6 meshes lying inside another removed, which removes 3 more structures; see
`reports/bodyparts3d-duplicates.md`), 12 body systems, 46 groups, 92 chunks.

**Licence date:** ADR 0005 says CC BY 4.0 "since 25 Feb 2025", but the DBCLS licence page
(https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html) shows it was last updated on
27 Feb 2025. We record the date the page shows; the ADR is left as decided.

**Credit (DBCLS's requested wording):** "BodyParts3D, © The Database Center for Life Science
licensed under CC Attribution 4.0 International", followed by "(modified)" in the app.

### Human Reference Atlas files

From `hubmapconsortium/hra-kg` (commit `3489e89`) and the HRA CDN, downloaded 8 Dec 2026 into
`raw/hra/` (see `docs/research/human-reference-atlas.md`, section 5):
`united-female-v1.10/3d-vh-f-united.glb` (374,505,632 bytes; MD5 matches the HRA DVC pointer),
`united-female-v1.10/crosswalk.csv`, `united-female-v1.10/metadata.yaml` and
`asct-b-3d-models-crosswalk-v1.10/asct-b-3d-models-crosswalk.csv` and its `metadata.yaml`. Their SHA-256 sums are in
`hra-female.sha256`; the importer reads only these files and stops if one differs. The male gap
organs in `raw/hra/` (heart, spinal cord, thymus) are research samples and are not used.

Counts after import (ADR 0008 IDs): 956 mesh nodes; 928 ship as 771 structures (287 FMA, 269
UBERON, 215 `hra-female-` IDs), 11 body systems (all but endocrine), 28 groups, 56 chunks. 28
nodes are excluded by `hra-female-overrides.json` (placenta set, liver surface patches lying on
the capsule, copies, spongy bone, fungiform papillae); it also records the mirrored Allen
brain, 17 ID decisions and 10 acknowledged side conflicts. Details: `reports/hra-female.md`.

**Credit:** see `licences/CREDITS.md`. HuBMAP asks for the dataset DOI and the HRA paper to be
cited.

## Known gaps

In BodyParts3D 4.0 (male), found while importing:

- **Heart:** chamber cavities, valves, papillary muscles, coronary vessels and three wall
  meshes: wall of right atrium (FMA:9457), wall of left atrium (FMA:9531) and a single,
  generically named "wall of ventricle" (FMA:13884). There is no whole-heart surface (no
  mesh for "heart", FMA:7088).
- **Lungs:** only the segmental bronchial trees; no lung surfaces or lobes.
- **Spinal cord:** only its central canal. **Nerves:** mostly cranial nerves of the orbit;
  few spinal or limb nerves.
- **Glands:** no thyroid gland; no lymph nodes.

A complete heart, lungs and spinal cord can come from the Human Reference Atlas (each needs
fitting to the BodyParts3D body and expert sign-off); thyroid, lymph nodes and nerves need
another source or an artist.

For the female body (HRA united female v1.10; checked against every node name in the GLB):

- Not in the GLB at all (artist work or another source): vulva, female urethra, ovarian
  vessels, skull, ribs, clavicle, scapula, arm, hand and foot bones, stomach, oesophagus,
  pharynx, thyroid and adrenal glands, limb vessels, spinal and limb nerves, and all muscles
  except the extraocular muscles and rectus femoris.
- In the GLB and imported with UBERON or set-scoped IDs (ADR 0008): skin, brain, heart chambers
  and valves, kidneys, ureters, bladder, liver, colon, mouth, trachea, vertebrae, hip bones,
  sacrum, sternum, spinal cord, thymus, lymph node.

## Not allowed

Assets with non-commercial (NC) or no-derivatives (ND) licences, or with an unknown licence.
