import type { BodySystemId, Lod } from '@helix/content-schema';

export type RenderBackend = 'webgpu' | 'webgl2';

/**
 * - `auto`: WebGPU when the device supports it, otherwise WebGL 2.
 * - `webgpu` / `webgl`: force one (for testing and the fallback switch in ADR 0002).
 */
export type RendererPreference = 'auto' | 'webgpu' | 'webgl';

export type ViewerEvent =
  | { type: 'backend'; backend: RenderBackend }
  /** The asset manifest loaded; lists the systems that have 3D data. `url` is the manifest used. */
  | { type: 'manifest'; url: string; systems: BodySystemId[]; sources: string[] }
  /** The first low-detail chunk is on screen and the model can be rotated and tapped. */
  | { type: 'interactive'; ms: number }
  | { type: 'chunk-loaded'; chunkId: string; lod: Lod; bytes: number; ms: number }
  /** Every chunk the current view needs (both detail levels) has loaded. */
  | { type: 'idle' }
  | { type: 'select'; structureId: string | null }
  | { type: 'error'; message: string };

export interface ViewerOptions {
  canvas: HTMLCanvasElement;
  /** URL of manifest.json. Chunk URLs inside it are resolved relative to this. */
  manifestUrl: string;
  /**
   * Used when `manifestUrl` is missing, for example on a fresh checkout where
   * the real 3D data has not been built yet. The `manifest` event says which one loaded.
   */
  fallbackManifestUrl?: string;
  /** Systems to show, in loading priority order (first loads first). */
  visibleSystems: readonly BodySystemId[];
  /** Hex colour per system, e.g. { skeletal: '#e8dcc4' }. */
  systemColors: Partial<Record<BodySystemId, string>>;
  /** Which renderer to use. Default: `auto`. */
  renderer?: RendererPreference;
  onEvent?: (event: ViewerEvent) => void;
}

export interface Viewer {
  setVisibleSystems(systems: readonly BodySystemId[]): void;
  /** Highlights a structure; null clears the selection. */
  select(structureId: string | null): void;
  /** Moves the camera to frame a structure. */
  focus(structureId: string): void;
  hide(structureId: string): void;
  /** Shows only this structure. */
  isolate(structureId: string): void;
  /** Makes every other structure see-through so this one stands out. */
  fadeOthers(structureId: string): void;
  /** Undoes hide, isolate and fade. */
  showAll(): void;
  dispose(): void;
}
