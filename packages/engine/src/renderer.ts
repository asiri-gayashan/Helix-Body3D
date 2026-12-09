import type { Camera, Scene, WebGLRenderer } from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import type { RenderBackend, RendererPreference } from './types.js';

/** The few renderer methods the viewer uses; both three.js renderers provide them. */
export interface RendererLike {
  setPixelRatio(ratio: number): void;
  setSize(width: number, height: number, updateStyle?: boolean): void;
  render(scene: Scene, camera: Camera): unknown;
  setAnimationLoop(callback: (() => void) | null): unknown;
  dispose(): void;
}

export interface CreatedRenderer {
  renderer: RendererLike;
  backend: RenderBackend;
}

async function webgpuAvailable(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    return (await gpu.requestAdapter()) !== null;
  } catch {
    return false;
  }
}

// Destructure only the renderer class from each import: using the whole module object
// stops the bundler from tree-shaking three.js (measured: +34 KB gzip on the entry).
type RendererCode =
  | { kind: 'webgpu'; WebGPURenderer: typeof WebGPURenderer }
  | { kind: 'webgl'; WebGLRenderer: typeof WebGLRenderer };

let rendererCode: { preference: RendererPreference; code: Promise<RendererCode> } | null = null;

/**
 * Downloads the renderer code the device will use: WebGPU where supported, otherwise WebGL 2.
 * Each renderer is a separate download (dynamic import), so a phone without WebGPU only
 * downloads the smaller WebGL renderer (ADR 0002). Call it early (before the canvas exists)
 * to start the download sooner; `createRenderer` reuses the same download.
 */
export function loadRendererCode(preference: RendererPreference): Promise<RendererCode> {
  if (rendererCode?.preference !== preference) {
    const code = (async (): Promise<RendererCode> => {
      if (preference !== 'webgl' && (await webgpuAvailable())) {
        const { WebGPURenderer } = await import('three/webgpu');
        return { kind: 'webgpu', WebGPURenderer };
      }
      const { WebGLRenderer } = await import('three');
      return { kind: 'webgl', WebGLRenderer };
    })();
    rendererCode = { preference, code };
    // A failed download can be tried again (Retry creates a new viewer).
    code.catch(() => {
      if (rendererCode?.code === code) rendererCode = null;
    });
  }
  return rendererCode.code;
}

/** Creates the renderer, with the code from `loadRendererCode`. */
export async function createRenderer(
  canvas: HTMLCanvasElement,
  preference: RendererPreference,
): Promise<CreatedRenderer> {
  const code = await loadRendererCode(preference);
  if (code.kind === 'webgpu') {
    const renderer = new code.WebGPURenderer({ canvas, antialias: true });
    await renderer.init();
    const isWebGPU = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
    return { renderer, backend: isWebGPU ? 'webgpu' : 'webgl2' };
  }
  const renderer = new code.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  return { renderer, backend: 'webgl2' };
}
