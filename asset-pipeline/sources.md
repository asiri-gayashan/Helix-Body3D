# 3D data sources

Record every dataset before using it: name, version, download date, URL, licence, and what we use it for.

| Source                                                                             | Version / date downloaded | Licence                       | Used for                              | Status             |
| ---------------------------------------------------------------------------------- | ------------------------- | ----------------------------- | ------------------------------------- | ------------------ |
| BodyParts3D (DBCLS)                                                                | to fill in                | CC BY 4.0 (since 25 Feb 2025) | Male body, structure IDs (FMA)        | Not downloaded yet |
| Human Reference Atlas 3D Reference Objects, "Body, Female" and organ sets (HuBMAP) | to fill in                | CC BY 4.0                     | Female body and organs                | Not downloaded yet |
| Z-Anatomy                                                                          | to fill in                | CC BY-SA 4.0                  | Only if needed; share-alike applies   | Not planned yet    |
| Helix demo shapes (`scripts/make-demo-assets.mjs`)                                 | generated                 | Our own                       | Placeholders for building and testing | In use             |

### BodyParts3D files

`isa_BP3D_4.0_obj_99.zip`, `partof_BP3D_4.0_obj_99.zip` and the six text files (parts lists,
inclusion relation lists, element parts), from
https://dbarchive.biosciencedbc.jp/data/bodyparts3d/LATEST/. The IS-A archive holds all 1,258
PART-OF meshes plus 976 more. Both archives passed `unzip -t`.

## Known gaps

In BodyParts3D 4.0 (male), found while importing:

- **Heart:** made of its chambers (cavities), valves, papillary muscles and coronary vessels;
  there is no separate heart-wall surface.
- **Lungs:** only the segmental bronchial trees; no lung surfaces or lobes.
- **Spinal cord:** only its central canal. **Nerves:** mostly cranial nerves of the orbit;
  few spinal or limb nerves.
- **Glands:** no thyroid gland; no lymph nodes.

Human Reference Atlas organs (heart, lungs, spinal cord, thyroid, lymph nodes) can fill these.

For the female body (artist work if the Human Reference Atlas lacks them):

- Vulva
- Female urethra
- Ovarian vessels

## Not allowed

Assets with non-commercial (NC) or no-derivatives (ND) licences, or with an unknown licence.
