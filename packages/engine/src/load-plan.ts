import type { AssetManifest, BodySystemId, Chunk } from '@helix/content-schema';

export interface LoadPlanOptions {
  /** Visible systems in priority order: the first system loads first. */
  visibleSystems: readonly BodySystemId[];
  /** Chunk IDs that are already loaded or loading. */
  loaded: ReadonlySet<string>;
  /** The user's data saver is on: skip detailed chunks. */
  saveData?: boolean;
}

/**
 * Decides which chunks to fetch next, and in which order.
 *
 * 1. Low-detail chunks (lod 0) of visible systems, so the model is usable fast.
 * 2. Detailed chunks (lod 1) of visible systems, loaded in the background.
 *
 * Within each step, systems keep the priority order given, and smaller chunks go first
 * so something appears on screen as early as possible. Hidden systems never load.
 */
export function planLoadOrder(manifest: AssetManifest, options: LoadPlanOptions): Chunk[] {
  const rank = new Map(options.visibleSystems.map((system, index) => [system, index]));
  const pending = manifest.chunks.filter(
    (chunk) => rank.has(chunk.system) && !options.loaded.has(chunk.id),
  );

  const byPriority = (a: Chunk, b: Chunk): number =>
    (rank.get(a.system) ?? 0) - (rank.get(b.system) ?? 0) || a.bytes - b.bytes;

  const lowDetail = pending.filter((chunk) => chunk.lod === 0).sort(byPriority);
  const detailed = options.saveData
    ? []
    : pending.filter((chunk) => chunk.lod === 1).sort(byPriority);

  return [...lowDetail, ...detailed];
}

export function plannedBytes(chunks: readonly Chunk[]): number {
  return chunks.reduce((sum, chunk) => sum + chunk.bytes, 0);
}
