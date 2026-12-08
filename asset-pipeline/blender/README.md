# Blender scripts

BodyParts3D does not need Blender: `scripts/import-bodyparts3d.mjs` converts it directly.
Blender scripts are for sources that need manual cleanup (for example Human Reference Atlas
organs, or artist-made parts). To be written by the 3D Asset Pipeline agent when needed:

1. `import_bodyparts3d.py`: import OBJ parts, set units to metres, apply a consistent orientation (+Y up, facing +Z).
2. `assign_structure_ids.py`: name each mesh with its FMA ID from the BodyParts3D element list.
3. `export_chunks.py`: group meshes by system and region and export `<system>__<region>.glb`.

Run with `blender --background --python <script>.py -- <args>`.
