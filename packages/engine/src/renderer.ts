import type { Camera, Scene } from 'three';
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

/**
 * Creates the renderer. Each renderer is a separate download (dynamic import), so a
 * phone without WebGPU only downloads the smaller WebGL renderer (ADR 0002).
 */
export async function createRenderer(
  canvas: HTMLCanvasElement,
  preference: RendererPreference,
): Promise<CreatedRenderer> {
  if (preference !== 'webgl' && (await webgpuAvailable())) {
    const { WebGPURenderer } = await import('three/webgpu');
    const renderer = new WebGPURenderer({ canvas, antialias: true });
    await renderer.init();
    const isWebGPU = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend === true;
    return { renderer, backend: isWebGPU ? 'webgpu' : 'webgl2' };
  }
  const { WebGLRenderer } = await import('three');
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  return { renderer, backend: 'webgl2' };
}
