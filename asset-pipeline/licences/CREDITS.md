# Credits

These credits must appear in the app (About / Credits) and wherever the app is described.

## 3D anatomy data

- **BodyParts3D**, © The Database Center for Life Science licensed under CC Attribution 4.0
  International. Release 4.0 (licence page updated 27 Feb 2025), downloaded 8 Dec 2026 from
  https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html. Modified: converted to
  glTF, parts of the same structure joined, duplicate meshes removed, re-oriented, split into
  chunks, simplified and compressed. The app shows the credit line from the asset manifest,
  exactly: "BodyParts3D, © The Database Center for Life Science licensed under CC Attribution
  4.0 International (modified)" (`SOURCE_CREDIT` in `scripts/import-bodyparts3d.mjs`).
- **Human Reference Atlas 3D Reference Object Library** (HRA v2.5), HuBMAP: Kristen Browne,
  Heidi Schlehlein, Bruce W. Herr II, Ellen Quardokus, Andreas Bueckle and Katy Börner,
  https://humanatlas.io/3d-reference-library. Female body: _3D Reference Organ Set for Female
  v1.10_, Kristen Browne and Heidi Schlehlein, https://doi.org/10.48539/HBM637.DWBM.744, with
  the _ASCT+B Tables to 3D Reference Object Library Crosswalk v1.10_ (Ellen M. Quardokus, Heidi
  Schlehlein, Bruce W. Herr II and Katy Börner, https://doi.org/10.48539/HBM626.BRWN.943). Made
  from Visible Human Project® data of the U.S. National Library of Medicine. Licensed under
  CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Downloaded 8 Dec 2026. Modified:
  converted, node transforms baked, re-centred, parts of the same structure joined, simplified,
  split into chunks and compressed. The app shows the credit line from the asset manifest
  (`SOURCE_CREDIT` in `scripts/import-hra.mjs`). HuBMAP also asks for the HRA paper to be cited
  where HRA data is described: Börner, K., Blood, P.D., Silverstein, J.C. et al. "Human
  BioMolecular Atlas Program (HuBMAP): 3D Human Reference Atlas construction and usage."
  _Nature Methods_ 22, 845–860 (2025). https://doi.org/10.1038/s41592-024-02563-5

## Software

Open-source libraries are listed with their licences by `pnpm licenses list`. Main ones: three.js (MIT), React (MIT), Zustand (MIT), Zod (MIT), glTF Transform (MIT), meshoptimizer (MIT).
