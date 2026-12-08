import { z } from 'zod';
import { BodySystemIdSchema, RegionIdSchema, StructureIdSchema } from './structure.js';

/** Hard limit from the speed budget: every compressed chunk must be 3 MB or less. */
export const MAX_CHUNK_BYTES = 3 * 1024 * 1024;

/**
 * Level of detail:
 * - 0 = low-poly, loaded first so the model is usable within 2 seconds
 * - 1 = detailed, loaded in the background for what is on screen
 */
export const LodSchema = z.union([z.literal(0), z.literal(1)]);
export type Lod = z.infer<typeof LodSchema>;

export const ChunkSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  /** Path relative to the manifest file. Contains a content hash so it can be cached forever. */
  url: z.string().min(1),
  bytes: z.number().int().positive().max(MAX_CHUNK_BYTES),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  system: BodySystemIdSchema,
  region: RegionIdSchema,
  lod: LodSchema,
  /** Structure IDs inside this chunk. Mesh names in the GLB must equal these IDs. */
  structures: z.array(StructureIdSchema).min(1),
});
export type Chunk = z.infer<typeof ChunkSchema>;

export const AssetManifestSchema = z.object({
  schemaVersion: z.literal(1),
  generatedAt: z.iso.datetime(),
  /** Short label of where the meshes came from, shown on the credits screen. */
  sources: z.array(z.string().min(1)).min(1),
  chunks: z.array(ChunkSchema).min(1),
});
export type AssetManifest = z.infer<typeof AssetManifestSchema>;

/**
 * Every chunk needs both detail levels, holding the same structures. Pairs are matched by
 * chunk ID without its `-lod<n>` ending (a region can be split into several parts).
 */
export function checkLodPairs(manifest: AssetManifest): string[] {
  const problems: string[] = [];
  const byKey = new Map<string, Chunk[]>();
  for (const chunk of manifest.chunks) {
    const key = chunk.id.replace(/-lod\d$/, '');
    byKey.set(key, [...(byKey.get(key) ?? []), chunk]);
  }
  for (const [key, chunks] of byKey) {
    const lods = new Set(chunks.map((c) => c.lod));
    if (!lods.has(0) || !lods.has(1)) problems.push(`${key}: needs both detail levels`);
    const ids = chunks.map((c) => [...c.structures].sort().join(','));
    if (new Set(ids).size > 1) problems.push(`${key}: detail levels hold different structures`);
  }
  return problems;
}
