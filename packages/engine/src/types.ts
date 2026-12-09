import type { BodySystemId, Lod } from '@helix/content-schema';
import type { CameraView, Direction, ZoomDirection } from './camera-moves.js';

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
  /**
   * Every low-detail chunk of the visible systems is on screen: the whole body can be seen,
   * not just its first part. `interactive` fires earlier (first chunk), so both are measured.
   */
  | { type: 'lod0-complete'; ms: number }
  /** `fatal`: nothing can be shown (for example no manifest), so the app should offer a retry. */
  | { type: 'error'; message: string; fatal?: boolean };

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
  /** Opacity per system (default 1). A value below 1 draws the system see-through and picks it last. */
  systemOpacity?: Partial<Record<BodySystemId, number>>;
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
  /**
   * Turns the model 15 degrees, as if dragging it that way. Animated (instant when the user
   * prefers reduced motion); repeated calls add up, so a held key keeps turning smoothly.
   */
  rotate(direction: Direction): void;
  /** Slides the view by about 10% of the visible height. The model moves the way the arrow points. */
  pan(direction: Direction): void;
  /** Moves the camera 1.25x closer or further, within the controls' distance limits. */
  zoom(direction: ZoomDirection): void;
  /** Returns to the view the app started in. */
  resetView(): void;
  /** Where the camera is now. Useful for tests and a future "share this view" link. */
  getView(): CameraView;
  dispose(): void;
}
