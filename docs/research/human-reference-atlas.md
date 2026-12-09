# Human Reference Atlas 3D reference organs: files, licence and placement

- Date of research: 8 December 2026
- Roles: Security, Privacy & Licensing; 3D Asset Pipeline
- Status: research only, nothing imported into the app. For review by project-manager (licence) and
  performance-engineer (pipeline).
- Sizes are in decimal megabytes (1 MB = 1,000,000 bytes). "Measured" means we measured it ourselves
  from the files (method in section 3).

## Summary

- **Current release:** HRA v2.5, dated 15 June 2026. It has 84 `ref-organ` digital objects: 83
  organ models (including the two united bodies) and the 3D crosswalk table (`hra` collection v2.5 in
  `hubmapconsortium/hra-kg`). A v2.6 release may come in mid-December 2026;
  this is **not confirmed**.
- **Female body:** "3D Reference Organ Set for United, Female" **v1.10**: one GLB,
  **374.5 MB**, hosted **only on cdn.humanatlas.io** (blocked in our cloud shell).
- **Male gaps:** heart v1.3, lung v1.4 and spinal cord v1.1 fill the heart wall, lung and spinal
  cord gaps. They are on **GitHub** (4.1 + 10.9 + 0.5 MB).
- **Not filled by HRA:** **thyroid gland** (HRA has only the thyroid _cartilage_), **lymph nodes**
  (HRA has one generic lymph node model, not a set of nodes), and **spinal and limb nerves** (HRA
  has only the optic nerves).
- **The HRA female body is not a full body.** It is the skin plus selected organs. It has no skull,
  ribs or arm bones, no stomach, oesophagus or thyroid, and almost no muscles (details in section 3.8).
  This needs a product decision.
- **Licence:** CC BY 4.0 for every v2.5 reference organ, confirmed on official pages. No NC or ND
  terms, and no extra licence terms for app use. HuBMAP asks for citation.
- **Technical:** GLB (glTF 2.0), **metres**, **Y-up**, **+Z = front**, **+X = body's left** (the same
  axes as our BodyParts3D output). The origin is near mid-body. Organs are **already placed in body
  space**. The gap organs have no node transforms, but 4 other files do, so the importer must bake
  world transforms. There are no textures and no compression extensions. Node names look like
  `VH_F_left_ventricle`, and `crosswalk.csv` maps them to UBERON or FMA IDs.
- **Placement:** HRA organs do **not** fit the BodyParts3D male unchanged. After a feet-aligned
  scale they sit 2 to 6 cm off. Show HRA organs in the HRA body by default. Fit an organ into
  BodyParts3D only one organ at a time, with a measured fit and expert sign-off (section 4).
- **Download:** 397.8 MB with the PowerShell command in section 5 (374.5 MB of it is the female
  body). The optional HRA male body adds 241.7 MB.

## 1. Datasets

All rows are HRA v2.5 digital objects of type `ref-organ`, all CC BY 4.0. "In female body" means
the female organ is also inside the united female GLB, so it does not need a separate download.

| Need                      | Digital object (version, date)               | File                                       | Size (bytes) | Triangles (measured) | Hosted on          | DOI                                      |
| ------------------------- | -------------------------------------------- | ------------------------------------------ | -----------: | -------------------: | ------------------ | ---------------------------------------- |
| Full female body          | united-female v1.10, 2026-06-15              | `3d-vh-f-united.glb`                       |  374,505,632 |   not measured (CDN) | HRA CDN only (DVC) | https://doi.org/10.48539/HBM637.DWBM.744 |
| Full male body (optional) | united-male v1.10, 2026-06-15                | `3d-vh-m-united.glb`                       |  241,633,636 |   not measured (CDN) | HRA CDN only (DVC) | https://doi.org/10.48539/HBM833.WZWN.425 |
| Heart, male               | heart-male v1.3, 2024-06-15                  | `3d-vh-m-heart.glb`                        |    4,071,772 |              164,119 | GitHub and CDN     | https://doi.org/10.48539/HBM564.WKNG.249 |
| Heart, female             | heart-female v1.3, 2024-06-15                | `3d-vh-f-heart.glb` (in female body)       |    1,745,560 |               85,914 | GitHub and CDN     | https://doi.org/10.48539/HBM449.SHRV.225 |
| Lungs, male               | lung-male v1.4, 2024-06-15                   | `3d-vh-m-lung.glb`                         |   10,942,332 |              224,765 | GitHub and CDN     | https://doi.org/10.48539/HBM532.KLZD.394 |
| Lungs, female             | lung-female v1.4, 2024-06-15                 | `3d-vh-f-lung.glb` (in female body)        |   23,255,188 |              297,097 | GitHub and CDN     | https://doi.org/10.48539/HBM994.HXJP.575 |
| Spinal cord, male         | spinal-cord-male v1.1, 2024-06-15            | `3d-vh-m-spinal-cord.glb`                  |      490,652 |               16,358 | GitHub and CDN     | https://doi.org/10.48539/HBM575.VDJW.494 |
| Spinal cord, female       | spinal-cord-female v1.1, 2024-06-15          | `3d-vh-f-spinal-cord.glb` (in female body) |    7,657,228 |              288,912 | GitHub and CDN     | https://doi.org/10.48539/HBM242.QQQB.777 |
| Lymph node, male          | lymph-node-male v1.4, 2024-12-15             | `3d-nih-m-lymph-node.glb`                  |    7,414,024 |              254,663 | GitHub and CDN     | https://doi.org/10.48539/HBM532.TNXR.875 |
| Lymph node, female        | lymph-node-female v1.4, 2024-12-15           | `3d-nih-f-lymph-node.glb` (in female body) |    4,542,968 |              254,663 | GitHub and CDN     | https://doi.org/10.48539/HBM425.PTPB.732 |
| Thyroid gland             | none in HRA 3D                               | -                                          |            - |                    - | -                  | -                                        |
| Spinal and limb nerves    | none in HRA 3D (optic nerves only)           | -                                          |            - |                    - | -                  | -                                        |
| ID crosswalk (all organs) | asct-b-3d-models-crosswalk v1.10, 2026-06-15 | `asct-b-3d-models-crosswalk.csv`           |      332,136 |                    - | GitHub and CDN     | https://doi.org/10.48539/HBM626.BRWN.943 |

Each organ also has a small `crosswalk.csv` (node name to ontology ID) and `metadata.yaml` (title,
creators, licence, citation).

Other HRA v2.5 organs that may help later (all on GitHub): larynx, trachea and main bronchus (split
out of the lung), kidneys with renal pelvis, liver, pancreas, spleen, thymus, palatine tonsils, eyes,
pelvis, knees, intervertebral discs, mouth (male only on GitHub), skin, blood vessels (trunk and head
only). All 80 single-organ GLBs on GitHub add up to 465.9 MB.

### Download URLs

- CDN pattern (from the HRA processor and confirmed by the official `metadata.json` of
  united-female v1.10):
  `https://cdn.humanatlas.io/digital-objects/ref-organ/<name>/<version>/assets/<file>`
  - https://cdn.humanatlas.io/digital-objects/ref-organ/united-female/v1.10/assets/3d-vh-f-united.glb
  - https://cdn.humanatlas.io/digital-objects/ref-organ/united-male/v1.10/assets/3d-vh-m-united.glb
- GitHub pattern, pinned to commit `3489e89` of `hubmapconsortium/hra-kg` (4 Dec 2026):
  `https://raw.githubusercontent.com/hubmapconsortium/hra-kg/3489e89d03ef443e3c017902b5776c0764853394/digital-objects/ref-organ/<name>/<version>/raw/<file>`
- The united GLBs are not in git: the repo holds only DVC pointer files with the size and MD5
  (female `5e4aca68ceea6aa9b21aa9c333c54fec`, male `69857009518d156a390ebe42b57723f1`). The DVC
  remote is `https://cdn.humanatlas.io/dvc/hra-kg` (also blocked for us).

## 2. Licence and attribution

### Licence: CC BY 4.0, confirmed

- HuBMAP CCF 3D Reference Object Library page: "All CCF 3D reference objects are released under
  Attribution 4.0 International (CC BY 4.0)."
- Official CDN metadata for united-female v1.10 and united-male v1.10: `license` is
  https://creativecommons.org/licenses/by/4.0/.
- `hubmapconsortium/hra-kg` README: "All code is MIT Licensed. All data is CC-BY 4.0 Licensed."
- We checked the `license` field of all 84 `ref-organ` objects in the v2.5 collection (83 models and
  the crosswalk table) with a script: all 84 say CC BY 4.0. **No object has a different licence.**
- HuBMAP "Acknowledgement and Citation" page: by Steering Committee agreement (March 2022), HuBMAP
  data and resources are provided under CC BY 4.0, which needs attribution and a note of changes.

History to know: the brain models (made from the Allen human brain atlas) had other terms before
v1.3. Their metadata says that in v1.3 "an update in licensing occurred" and they are now CC BY 4.0.
v2.5 uses brain v1.4. Never use HRA files older than HRA v2.0 (December 2023) without checking their
licence.

### Source data

The organs were made from the Visible Human Project data of the U.S. National Library of Medicine
(NLM). NLM says the data is public domain and "a license is no longer required". "Visible Human
Project" is a registered trademark (®): use the name only as a factual credit.

### Terms beyond CC BY 4.0

- No extra licence terms for the 3D objects were found.
- HuBMAP asks (as a request, not a licence condition) that users cite the dataset DOIs, and the HRA
  paper for "HRA tools, APIs, or data": Börner, K., Blood, P.D., Silverstein, J.C. et al. "Human
  BioMolecular Atlas Program (HuBMAP): 3D Human Reference Atlas construction and usage." _Nature
  Methods_ 22, 845–860 (2025). https://doi.org/10.1038/s41592-024-02563-5
- For publications, HuBMAP asks outside users to add the sentence that starts "The results published
  here are in whole or in part based upon data generated by the NIH HuBMAP Program". This is for
  papers, not apps.
- HuBMAP also lists a Data Use Agreement (PDF). We did **not** read it (open question 9).

### Attribution text HRA gives (from each object's metadata)

United female v1.10 (`citation`):

> Browne, Kristen, and Heidi Schlehlein. 2026. _3D Reference Organ Set for Female, v1.10_.
> https://doi.org/10.48539/HBM637.DWBM.744. Accessed on June 15, 2026.

Library as a whole (`citationOverall`):

> Browne, Kristen, Heidi Schlehlein, Bruce W. Herr II, Ellen Quardokus, Andreas Bueckle, and Katy
> Börner. 2026. HuBMAP CCF 3D Reference Object Library. https://humanatlas.io/3d-reference-library.
> Accessed on June 15, 2026.

Male gap organs (`citation`):

> Browne, Kristen, and Heidi Schlehlein. 2024. "3D Reference Organ for Heart, Male v1.3."
> https://doi.org/10.48539/HBM564.WKNG.249.
>
> Browne, Kristen, and Heidi Schlehlein. 2024. "3D Reference Organ for Lung, Male v1.4."
> https://doi.org/10.48539/HBM532.KLZD.394.
>
> Browne, Kristen, and Heidi Schlehlein. 2024. _3D Reference Organ for Spinal Cord, Male, v1.1_.
> https://doi.org/10.48539/HBM575.VDJW.494.
>
> Yao, Li, Kristen Browne, and Heidi Schlehlein. 2024. "3D Reference Organ for Lymph Node, Male
> v1.4." https://doi.org/10.48539/HBM532.TNXR.875.

The HRA citations end with HRA's own "Accessed on" date. In our credits we use our download date.

### Proposed credit for `asset-pipeline/licences/CREDITS.md` (add only when we ship HRA data)

> **Human Reference Atlas 3D Reference Object Library** (HRA v2.5), HuBMAP: Kristen Browne, Heidi
> Schlehlein, Bruce W. Herr II, Ellen Quardokus, Andreas Bueckle and Katy Börner,
> https://humanatlas.io/3d-reference-library. Female body: _3D Reference Organ Set for Female v1.10_,
> Kristen Browne and Heidi Schlehlein, https://doi.org/10.48539/HBM637.DWBM.744. [One line per male
> organ used, with its DOI.] Made from Visible Human Project® data of the U.S. National Library of
> Medicine. Licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Downloaded
> [date]. Modified: converted, re-centred, split into chunks, simplified and compressed.

## 3. Technical facts for the importer

### 3.1 How we measured

- Downloaded 3 small male organs (heart, spinal cord, thymus) and read them with glTF Transform.
- For all 80 v2.5 single-organ GLBs on GitHub, we read only the GLB JSON header with HTTP Range
  requests. This gives node names, node transforms, accessor min/max (bounds), triangle counts,
  materials and extensions without downloading the meshes.
- Read the HRA processor code (`hubmapconsortium/hra-do-processor`) that turns these GLBs into the
  HRA knowledge graph.
- Ran the Khronos glTF Validator (npm `gltf-validator` 2.0.0-dev.3.10) on the downloaded samples and
  on the female heart.

### 3.2 Format

- Binary glTF 2.0 (`.glb`). Exported from Autodesk Maya with the babylon.js glTF exporter
  (`asset.generator` is "babylon.js glTF exporter for Autodesk MAYA 2023.2 v20220923.2" or
  "... 2023.3.5 v20260319.2").
- No extensions (no Draco, no meshopt), no textures, no images, no animations. All primitives are
  triangles.
- Materials: one PBR base colour per part, 1 to 21 materials per file. Example: the male heart has one
  material, `heart_mat`, base colour (0.59, 0.18, 0.16).

### 3.3 Units, axes and origin

- **Units: metres.** The male heart is 12.4 × 10.5 × 10.5 cm and the male skin is 1.824 m tall.
  The HRA processor multiplies GLB coordinates by 1000 to get millimetres
  (`normalize-ref-organ.js`: `scale([1000, 1000, 1000])`, `dimension_unit: 'millimeter'`).
- **Up axis: +Y.**
- **Front: +Z.** The heart and sternum have larger Z than the spinal cord and vertebrae.
- **Body's left: +X.** The left kidney, spleen and left lung are at +X.
- These are the same axes our BodyParts3D importer produces (Y-up, facing +Z, left at +X), so **no
  rotation is needed**, only a shift.
- **Origin: near mid-body, not at the feet.** Skin bounds (min to max, metres):

| Body   | X               | Y               | Z               | Height  |
| ------ | --------------- | --------------- | --------------- | ------- |
| Male   | -0.525 to 0.519 | -0.913 to 0.911 | -0.168 to 0.158 | 1.824 m |
| Female | -0.487 to 0.475 | -0.793 to 0.865 | -0.219 to 0.108 | 1.658 m |

To match our convention (feet at y = 0, centred in X and Z), shift by +0.913 m (male) or +0.793 m
(female) in Y, and centre X and Z from the skin bounds.

### 3.4 How organs are placed in the body

- **Every organ GLB is already in body space.** For example, the male heart is at y 0.42 to 0.53 m
  and the male spinal cord at y 0.28 to 0.75 m.
- In 76 of the 80 files, every node has an identity transform. This includes all the gap organs
  (heart, lung, spinal cord, lymph node). Four files have node transforms that place their meshes in
  the body: the female omentum and the female epiploic appendage (a parent node with a translation
  and scale 1.43), the male prostate (the vas deferens nodes are rotated -90° about X and scaled 100) and the male omentum (a 1 cm translation). **The importer must bake world transforms** into
  the vertices; it must not assume identity.
- HRA's own processor puts each organ in the body with a **pure translation** to the corner of its
  bounding box: no rotation and scale 1 (`placements` in `normalize-ref-organ.js`). The target is
  `hra-ccf-body#VHMale` or `#VHFemale`. In the HRA apps, the two bodies stand side by side in a
  shared frame (`VHMale` at x = -400 mm, `VHFemale` at x = +400 mm, in `hra-ccf-body` v2.0
  `bodies.jsonld`). We do not need that shared frame.
- **The male and female frames are separate bodies.** You cannot put a female organ in the male body
  or the other way round.
- **Positions change between releases.** In the 2020 united female (`hra-ccf-body` v1.2), the
  female heart is about 5.4 cm further forward and 2.9 cm lower than the v2.5 female heart, and the
  skin Z range is different. Take **all files of one sex from the same release**.
- The 2020 united male has the same frame size as v2.5 (skin y -0.898 to 0.909 m). Its heart has the
  same triangle count (164,119), shifted by up to 1.9 cm.

### 3.5 Mesh naming and IDs

- Node names: `VH_F_<structure>` and `VH_M_<structure>` (for example `VH_M_heart_left_ventricle`).
  The lymph node uses `Yao_<structure>` and the brain `Allen_<structure>`. Group nodes (organ,
  system) are parents of mesh nodes.
- Each organ's `crosswalk.csv` has the columns `node_name, OntologyID, label`. IDs are **UBERON or
  FMA**. The united-female crosswalk has 874 rows: 546 UBERON and 328 FMA.
- The overall table `asct-b-3d-models-crosswalk.csv` (v1.10) adds `node_type`: `organizational`
  (group), `mesh` or `surface` (a part of an organ's outer surface, for example "diaphragmatic surface
  of liver"). Mesh and surface rows: female 320 UBERON, 313 FMA, 34 without an ID; male 320 UBERON,
  280 FMA, 29 without an ID.
- Our rule is `FMA:<number>` IDs. About half the HRA meshes have only a UBERON ID, so we need a
  UBERON-to-FMA mapping or a decision record that allows `UBERON:<number>` (open question 3).

### 3.6 Polygon counts (measured, single-organ files)

| File                      | Triangles | Mesh nodes | Materials |
| ------------------------- | --------: | ---------: | --------: |
| `3d-vh-m-heart.glb`       |   164,119 |         14 |         1 |
| `3d-vh-f-heart.glb`       |    85,914 |         14 |         1 |
| `3d-vh-m-lung.glb`        |   224,765 |         58 |         6 |
| `3d-vh-f-lung.glb`        |   297,097 |         56 |         6 |
| `3d-vh-m-spinal-cord.glb` |    16,358 |         30 |         1 |
| `3d-vh-f-spinal-cord.glb` |   288,912 |         29 |         1 |
| `3d-nih-m-lymph-node.glb` |   254,663 |          7 |         5 |
| `3d-vh-m-skin.glb`        |   829,184 |          1 |         1 |
| `3d-vh-f-skin.glb`        |   266,696 |          1 |         1 |
| `3d-vh-m-mouth.glb`       | 2,010,895 |         22 |         8 |

All 80 single-organ files: female 5,478,993 triangles (248.8 MB), male 6,475,753 triangles
(217.1 MB). The united female GLB (374.5 MB) is larger than the female single files together. It
also holds parts that have no single file (vertebrae, female mouth and others, section 3.8), but we
have not checked what makes up the difference. Its triangle count is unknown until it is
downloaded.

### 3.7 What the gap organs contain

- **Heart:** 4 valves, 5 papillary muscles, left and right atrium, left and right ventricle,
  interventricular septum. We tested both hearts: the atria and ventricles are **hollow shells (the
  chamber walls)**, not cavity casts. Rays from each chamber's centre point cross its surface an
  even number of times, so the centre lies outside the solid, inside the hollow. The septum is a
  solid. So HRA gives the heart wall that BodyParts3D lacks. The anatomy expert must confirm.
- **Lungs:** left and right lung, lobes, hilum, and bronchopulmonary segments as surface meshes.
- **Spinal cord:** one mesh per segment, C1 to S5 in the male (30 meshes). The female file has 29.
- **Lymph node:** one generic, detailed lymph node (capsule, follicles, paracortex, medulla,
  afferent and efferent vessels, blood vessels). It is 1 to 2 cm across and placed once in the
  abdomen. This is a "structure of a lymph node" model, not a body map of lymph nodes. (The 2020
  united bodies placed two copies in the thighs.)
- **Thyroid gland:** not present. **Spinal and limb nerves:** not present.

### 3.8 What the HRA female body contains (from the v1.10 crosswalks)

- **Present:** skin; brain; eyes (with eye muscles and optic nerves); mouth (tongue, teeth); larynx,
  trachea, main bronchi, lungs; heart and the blood vessels of the trunk and head (no limb vessels);
  liver, gallbladder, biliary tree, pancreas, spleen, small and large intestine, omentum, epiploic
  appendages, abdominal fat; kidneys, renal pelvis, ureters, bladder; uterus, ovaries, fallopian
  tubes, vagina, uterine and ovarian ligaments, mammary glands, a full-term **placenta**; thymus,
  palatine tonsils, one lymph node; spinal cord, vertebrae, intervertebral discs, hip bones, sacrum,
  coccyx, sternum; knee sets (femur, tibia, fibula, patella, menisci, ligaments, rectus femoris).
- **Not in the crosswalk:** skull, ribs, clavicle, scapula, arm and hand bones, foot bones, stomach,
  oesophagus, thyroid, adrenal glands, urethra, vulva, ovarian vessels, most muscles, peripheral
  nerves, limb vessels.
- The crosswalk lists only mapped structures. The GLB may hold unmapped nodes. Check the node list
  after download (open question 8).
- These exist **only inside the united GLB** (no single file): vertebrae, vagina, uterine and ovarian
  ligaments, biliary tree, gallbladder, and the female mouth.

### 3.9 Validator results

| File                                              | Errors | Warnings | Notes                                                             |
| ------------------------------------------------- | -----: | -------: | ----------------------------------------------------------------- |
| `3d-vh-m-heart.glb` (heart-male v1.3)             |    408 |        0 | `ACCESSOR_VECTOR3_NON_UNIT`: zero-length normals, all in one mesh |
| `3d-vh-f-heart.glb` (heart-female v1.3)           |      0 |        0 |                                                                   |
| `3d-vh-m-spinal-cord.glb` (spinal-cord-male v1.1) |      0 |        0 |                                                                   |
| `3d-vh-m-thymus.glb` (thymus-male v1.3)           |      0 |        0 |                                                                   |

All four have 3 hints (`BUFFER_VIEW_TARGET_MISSING`). The importer must recompute normals, which also
fixes the heart errors.

## 4. HRA body compared with BodyParts3D, and where to show HRA organs

| Measured            | BodyParts3D male (our import)     | HRA male (v2.5 skin)          | HRA female (v2.5 skin)        |
| ------------------- | --------------------------------- | ----------------------------- | ----------------------------- |
| Height              | 1.730 m                           | 1.824 m                       | 1.658 m                       |
| Width               | 0.667 m (arms at the sides)       | 1.043 m (arms away from body) | 0.962 m (arms away from body) |
| Depth               | 0.292 m                           | 0.326 m                       | 0.327 m                       |
| Origin              | feet at y = 0, centred in X and Z | near mid-body                 | near mid-body                 |
| Axes and units      | Y-up, +Z front, +X left, metres   | same                          | same                          |
| Donor (source page) | not checked                       | 180.3 cm, 38 years            | 171.2 cm, 59 years            |

"Arms away from body" is inferred from the width; we did not view the models. The HRA skin heights
do not match the donor heights on the HuBMAP page (male +2.1 cm, female -5.4 cm). We could not
explain this (open question 6).

**Fit test.** We scaled the HRA male uniformly to the BodyParts3D height (factor 0.948), aligned the
feet and centred X and Z. Then we compared organ centres:

| Organ                                                                            | Centre offset after scaling |
| -------------------------------------------------------------------------------- | --------------------------: |
| Heart (HRA whole heart; BodyParts3D right atrium wall and left ventricle cavity) |                      1.9 cm |
| Left kidney                                                                      |                      3.8 cm |
| Right kidney                                                                     |                      3.9 cm |
| Spleen                                                                           |                      5.7 cm |

A kidney is about 11 cm long, so a 4 cm error is plainly visible. The organs would cut through
BodyParts3D ribs, vessels and neighbouring organs. The two models come from different people in
different poses, so one global transform cannot fit them.

### Recommendation

1. **Show HRA organs in the HRA body.** The female body is its own model, in its own frame. Convert it
   with a translation only (feet to y = 0, centre X and Z; no rotation, it is already in metres). Do
   not mix it with BodyParts3D male parts.
2. **Do not drop HRA male organs into the BodyParts3D male as they are.**
3. If the product needs the heart wall, lungs or spinal cord inside the BodyParts3D male, **fit each
   organ separately**: an affine or similarity fit (for example ICP) to BodyParts3D anchor
   structures. Use the vertebral canal for the spinal cord, the bronchial trees and rib cage for the
   lungs, and the chambers and great vessels for the heart. Do one organ per change. Report the
   remaining fit error, agree a limit with performance-engineer and the anatomy expert (for example
   5 mm mean surface distance), and get expert sign-off. Start with the spinal cord, which has the
   clearest anchor. The heart is hardest, because HRA walls must enclose BodyParts3D cavities without
   poking through.
4. Thyroid, lymph nodes and nerves need another source or artist work. HRA cannot fill them.
5. Ask the Product Owner how to present the female body, because it is far from complete (section
   3.8). This affects ADR 0005, which lists only vulva, female urethra and ovarian vessels as artist
   gaps.

## 5. Download route

### What our cloud shell can reach (tested 8 Dec 2026 with `curl -s -o /dev/null -m 15 -w "%{http_code}"`)

| Host                                                                                | Result          |
| ----------------------------------------------------------------------------------- | --------------- |
| cdn.humanatlas.io, humanatlas.io, apps.humanatlas.io, lod.humanatlas.io, zenodo.org | `000` (blocked) |
| github.com (`git clone`, `git ls-remote`)                                           | works           |
| raw.githubusercontent.com (`hubmapconsortium/hra-kg` files)                         | `200` / `206`   |
| api.github.com for `hubmapconsortium` repos                                         | refused (gated) |

### Where the files are

- **On GitHub** (`hubmapconsortium/hra-kg`, plain git files, no LFS): every v2.5 single-organ GLB
  except the female mouth, plus all `crosswalk.csv` and `metadata.yaml` files.
- **CDN only**: united-female v1.10 and united-male v1.10 GLBs (DVC pointers in git), and
  female mouth v1.0.
- **Older united bodies on GitHub** (`hubmapconsortium/ccf-releases`, folder `v2.0/models`, HRA v2.0,
  December 2023, organ set v1.5): `3d-vh-f-united.glb.7z` (78,359,995 bytes) and
  `3d-vh-m-united.glb.zip` (85,967,961 bytes). Not recommended: they are older than the v2.5 organs.
  We did not check whether v1.5 and v1.10 share the same frame.

### Sample downloaded into this workspace

`asset-pipeline/raw/hra/` (git-ignored), 5,044,118 bytes:

| Folder                              | Files                                                                 | SHA-256 of the GLB                                                 |
| ----------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------ |
| `heart-male-v1.3/`                  | `3d-vh-m-heart.glb` (4,071,772), `crosswalk.csv`, `metadata.yaml`     | `689df039c8bc264ea06a44cd926762976f0666c0ff2dc532d046409b185e6b0c` |
| `spinal-cord-male-v1.1/`            | `3d-vh-m-spinal-cord.glb` (490,652), `crosswalk.csv`, `metadata.yaml` | `b8a2c2a288a8f7af84d5b93900b3c506a7996aa28518e9fb8a3ab9b6db6e6827` |
| `thymus-male-v1.3/`                 | `3d-vh-m-thymus.glb` (74,912), `crosswalk.csv`, `metadata.yaml`       | `33119356ac2a1108bf8aeec7d27ab908213464e0dd4a8e0bd390f40a8848c933` |
| `united-female-v1.10/`              | `crosswalk.csv`, `metadata.yaml`, `3d-vh-f-united.glb.dvc` (no GLB)   | -                                                                  |
| `asct-b-3d-models-crosswalk-v1.10/` | `asct-b-3d-models-crosswalk.csv`, `metadata.yaml`                     | -                                                                  |

### Files to download on the Windows PC

| File                                                      |               Size (bytes) | Source                                                                                            | Licence   |
| --------------------------------------------------------- | -------------------------: | ------------------------------------------------------------------------------------------------- | --------- |
| `united-female-v1.10/3d-vh-f-united.glb`                  |                374,505,632 | https://cdn.humanatlas.io/digital-objects/ref-organ/united-female/v1.10/assets/3d-vh-f-united.glb | CC BY 4.0 |
| `united-female-v1.10/crosswalk.csv`                       |                     58,346 | GitHub `hra-kg`                                                                                   | CC BY 4.0 |
| `united-female-v1.10/metadata.yaml`                       |                      2,092 | GitHub `hra-kg`                                                                                   | CC BY 4.0 |
| `heart-male-v1.3/3d-vh-m-heart.glb`                       |                  4,071,772 | GitHub `hra-kg`                                                                                   | CC BY 4.0 |
| `lung-male-v1.4/3d-vh-m-lung.glb`                         |                 10,942,332 | GitHub `hra-kg`                                                                                   | CC BY 4.0 |
| `spinal-cord-male-v1.1/3d-vh-m-spinal-cord.glb`           |                    490,652 | GitHub `hra-kg`                                                                                   | CC BY 4.0 |
| `lymph-node-male-v1.4/3d-nih-m-lymph-node.glb`            |                  7,414,024 | GitHub `hra-kg`                                                                                   | CC BY 4.0 |
| `crosswalk.csv` and `metadata.yaml` for the 4 male organs |                     18,941 | GitHub `hra-kg`                                                                                   | CC BY 4.0 |
| `asct-b-3d-models-crosswalk-v1.10/` (CSV and metadata)    |                    335,456 | GitHub `hra-kg`                                                                                   | CC BY 4.0 |
| **Total**                                                 | **397,839,247** (397.8 MB) |                                                                                                   |           |
| Optional: `united-male-v1.10/` (GLB, crosswalk, metadata) |     241,693,167 (241.7 MB) | CDN and GitHub                                                                                    | CC BY 4.0 |

### PowerShell command (Windows)

Paste into Windows PowerShell. It creates the folders, downloads each file, and checks the
female body against the MD5 from the HRA DVC pointer.

```powershell
$ProgressPreference = 'SilentlyContinue'
$root = 'E:\Project\asset-pipeline\raw\hra'
$gh   = 'https://raw.githubusercontent.com/hubmapconsortium/hra-kg/3489e89d03ef443e3c017902b5776c0764853394/digital-objects'
$cdn  = 'https://cdn.humanatlas.io/digital-objects'
$files = @(
  @{ dir = 'united-female-v1.10'; url = "$cdn/ref-organ/united-female/v1.10/assets/3d-vh-f-united.glb"; md5 = '5E4ACA68CEEA6AA9B21AA9C333C54FEC' }
  @{ dir = 'united-female-v1.10'; url = "$gh/ref-organ/united-female/v1.10/raw/crosswalk.csv" }
  @{ dir = 'united-female-v1.10'; url = "$gh/ref-organ/united-female/v1.10/raw/metadata.yaml" }
  @{ dir = 'heart-male-v1.3'; url = "$gh/ref-organ/heart-male/v1.3/raw/3d-vh-m-heart.glb" }
  @{ dir = 'heart-male-v1.3'; url = "$gh/ref-organ/heart-male/v1.3/raw/crosswalk.csv" }
  @{ dir = 'heart-male-v1.3'; url = "$gh/ref-organ/heart-male/v1.3/raw/metadata.yaml" }
  @{ dir = 'lung-male-v1.4'; url = "$gh/ref-organ/lung-male/v1.4/raw/3d-vh-m-lung.glb" }
  @{ dir = 'lung-male-v1.4'; url = "$gh/ref-organ/lung-male/v1.4/raw/crosswalk.csv" }
  @{ dir = 'lung-male-v1.4'; url = "$gh/ref-organ/lung-male/v1.4/raw/metadata.yaml" }
  @{ dir = 'spinal-cord-male-v1.1'; url = "$gh/ref-organ/spinal-cord-male/v1.1/raw/3d-vh-m-spinal-cord.glb" }
  @{ dir = 'spinal-cord-male-v1.1'; url = "$gh/ref-organ/spinal-cord-male/v1.1/raw/crosswalk.csv" }
  @{ dir = 'spinal-cord-male-v1.1'; url = "$gh/ref-organ/spinal-cord-male/v1.1/raw/metadata.yaml" }
  @{ dir = 'lymph-node-male-v1.4'; url = "$gh/ref-organ/lymph-node-male/v1.4/raw/3d-nih-m-lymph-node.glb" }
  @{ dir = 'lymph-node-male-v1.4'; url = "$gh/ref-organ/lymph-node-male/v1.4/raw/crosswalk.csv" }
  @{ dir = 'lymph-node-male-v1.4'; url = "$gh/ref-organ/lymph-node-male/v1.4/raw/metadata.yaml" }
  @{ dir = 'asct-b-3d-models-crosswalk-v1.10'; url = "$gh/ref-organ/asct-b-3d-models-crosswalk/v1.10/raw/asct-b-3d-models-crosswalk.csv" }
  @{ dir = 'asct-b-3d-models-crosswalk-v1.10'; url = "$gh/ref-organ/asct-b-3d-models-crosswalk/v1.10/raw/metadata.yaml" }
)
foreach ($f in $files) {
  $dir = Join-Path $root $f.dir
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $out = Join-Path $dir ($f.url.Split('/')[-1])
  Write-Host "Downloading $($f.url)"
  Invoke-WebRequest -Uri $f.url -OutFile $out -UseBasicParsing
  if ($f.md5) {
    $hash = (Get-FileHash -Path $out -Algorithm MD5).Hash
    if ($hash -eq $f.md5) { Write-Host "MD5 OK: $out" } else { Write-Warning "MD5 MISMATCH: $out ($hash)" }
  }
}
Get-ChildItem -Path $root -Recurse -File | Select-Object FullName, Length | Format-Table -AutoSize
```

Optional, only if we decide to show the HRA male body (241.7 MB more):

```powershell
$ProgressPreference = 'SilentlyContinue'
$dir = 'E:\Project\asset-pipeline\raw\hra\united-male-v1.10'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Invoke-WebRequest -UseBasicParsing -Uri 'https://cdn.humanatlas.io/digital-objects/ref-organ/united-male/v1.10/assets/3d-vh-m-united.glb' -OutFile "$dir\3d-vh-m-united.glb"
Invoke-WebRequest -UseBasicParsing -Uri 'https://raw.githubusercontent.com/hubmapconsortium/hra-kg/3489e89d03ef443e3c017902b5776c0764853394/digital-objects/ref-organ/united-male/v1.10/raw/crosswalk.csv' -OutFile "$dir\crosswalk.csv"
Invoke-WebRequest -UseBasicParsing -Uri 'https://raw.githubusercontent.com/hubmapconsortium/hra-kg/3489e89d03ef443e3c017902b5776c0764853394/digital-objects/ref-organ/united-male/v1.10/raw/metadata.yaml' -OutFile "$dir\metadata.yaml"
(Get-FileHash -Path "$dir\3d-vh-m-united.glb" -Algorithm MD5).Hash  # expect 69857009518D156A390EBE42B57723F1
```

## 6. Risks and open questions

1. **The female body is incomplete** (section 3.8). This is a product decision for the Product Owner.
   ADR 0005 lists far fewer artist gaps than there really are.
2. **Size and speed.** The united female is 374.5 MB raw, with an unknown triangle count. Single
   parts are very dense: each eye has 347k triangles, the right mammary gland 585k, the female
   intervertebral discs 605k, one lymph node 255k and the male mouth 2.0M. Heavy simplification is
   needed to keep every chunk at 3 MB or less. Measure after import.
3. **IDs.** About half the HRA meshes have UBERON IDs only, and 34 female mesh rows have no ID. This
   needs a UBERON-to-FMA mapping or a decision record on ID formats.
4. **Release drift.** HRA v2.6 may appear around 15 December 2026 (not confirmed). Pin v2.5 files and
   the `hra-kg` commit, and record the download date.
5. **Source mesh errors.** The male heart has zero-length normals. Recompute normals in the importer.
6. **Skin heights do not match the donor heights.** Unexplained.
7. **Placenta (full term)** is part of the female set. Hide it by default (pregnancy only).
8. **United GLB contents not verified** (CDN only). After download, list its nodes and bounds, and
   check that its organs match the single-organ files.
9. **HuBMAP Data Use Agreement** not read. It is probably for consortium data access, not for openly
   published reference objects. Ask the human legal advisor to confirm.
10. **Brain licence chain.** The HRA brain comes from the Allen human brain atlas and was relicensed
    by HRA to CC BY 4.0 in v1.3. Low risk; mention to the legal advisor if we ship the HRA brain.
11. **`asset-pipeline/sources.md`** still says HRA can fill the thyroid and lymph node gaps. This
    research shows it cannot. The pipeline owner should correct that text in a separate change.

## Sources

Official HRA / HuBMAP:

- HRA knowledge graph data repository (digital objects, DVC pointers, README licence line):
  https://github.com/hubmapconsortium/hra-kg (commit `3489e89d03ef443e3c017902b5776c0764853394`,
  4 Dec 2026)
- HRA v2.5 collection list:
  https://github.com/hubmapconsortium/hra-kg/blob/main/digital-objects/collection/hra/v2.5/raw/digital-objects.yaml
- United female v1.10 files:
  https://github.com/hubmapconsortium/hra-kg/tree/main/digital-objects/ref-organ/united-female/v1.10/raw
- DVC remote config: https://github.com/hubmapconsortium/hra-kg/blob/main/.dvc/config
- Body frames (`VHMale`, `VHFemale`):
  https://github.com/hubmapconsortium/hra-kg/blob/main/digital-objects/graph/hra-ccf-body/v2.0/raw/bodies.jsonld
- Official CDN metadata, united female v1.10:
  https://cdn.humanatlas.io/digital-objects/ref-organ/united-female/v1.10/metadata.json
- Official CDN metadata, united male v1.10:
  https://cdn.humanatlas.io/digital-objects/ref-organ/united-male/v1.10/metadata.json
- HRA processor, organ placement and units:
  https://github.com/hubmapconsortium/hra-do-processor/blob/main/src/normalization/normalize-ref-organ.js
- HRA processor, CDN URL pattern:
  https://github.com/hubmapconsortium/hra-do-processor/blob/main/src/utils/context.js and
  https://github.com/hubmapconsortium/hra-do-processor/blob/main/src/normalization/utils.js
- CCF 3D Reference Object Library (licence sentence, donor heights):
  https://hubmapconsortium.github.io/ccf/pages/ccf-3d-reference-library.html
- Older releases (v2.0 united archives, release notes): https://github.com/hubmapconsortium/ccf-releases
- HuBMAP acknowledgement and citation (CC BY 4.0 agreement, HRA paper):
  https://hubmapconsortium.org/acknowledgement-in-publications
- HRA paper: https://doi.org/10.1038/s41592-024-02563-5
- HRA Knowledge Graph v2.4 on Zenodo (release history): https://zenodo.org/records/18262825
- SOP "Using 3D Reference Objects" v1.1.0 (file naming): https://zenodo.org/records/5944025
- HRA 3D portal (JavaScript app; text not readable by our tools): https://humanatlas.io/3d-reference-library
- NIH 3D HRA collection (another host; entries not checked): https://3d.nih.gov/collections/40

Source data and licence:

- NLM Visible Human Project: https://nlm.nih.gov/research/visible/visible_human.html and
  https://www.nlm.nih.gov/research/visible/getting_data.html
- CC BY 4.0: https://creativecommons.org/licenses/by/4.0/
