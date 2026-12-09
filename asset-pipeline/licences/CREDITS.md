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
- **Human Reference Atlas 3D Reference Objects**, HuBMAP, licensed under CC BY 4.0. Not used
  yet; planned for the female body. Add the exact version and link when downloaded.

## Software

Open-source libraries are listed with their licences by `pnpm licenses list`. Main ones: three.js (MIT), React (MIT), Zustand (MIT), Zod (MIT), glTF Transform (MIT), meshoptimizer (MIT).
