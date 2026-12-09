# 3D data sources

Record every dataset before using it: name, version, download date, URL, licence, and what we use it for.

| Source                                                                             | Version / date downloaded | Licence                                      | Used for                                          | Status            |
| ---------------------------------------------------------------------------------- | ------------------------- | -------------------------------------------- | ------------------------------------------------- | ----------------- |
| BodyParts3D (DBCLS)                                                                | Release 4.0 / 8 Dec 2026  | CC BY 4.0 (licence page updated 27 Feb 2025) | Male body (1,642 structures), structure IDs (FMA) | In use            |
| Human Reference Atlas 3D Reference Objects, "Body, Female" and organ sets (HuBMAP) | HRA v2.5 / 2026-12-08     | CC BY 4.0 (confirmed)                        | Female body; male gap organs                      | Sample downloaded |
| Z-Anatomy                                                                          | to fill in                | CC BY-SA 4.0                                 | Only if needed; share-alike applies               | Not planned yet   |
| Helix demo shapes (`scripts/make-demo-assets.mjs`)                                 | generated                 | Our own                                      | Placeholders for building and testing             | In use            |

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

For the female body (artist work if the Human Reference Atlas lacks them):

- Vulva
- Female urethra
- Ovarian vessels

## Not allowed

Assets with non-commercial (NC) or no-derivatives (ND) licences, or with an unknown licence.
