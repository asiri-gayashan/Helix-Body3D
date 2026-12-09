import type { RendererPreference } from '@helix/engine';

/** `?renderer=webgl` or `?renderer=webgpu` in the URL forces a renderer; default is auto. */
export function rendererFromUrl(): RendererPreference {
  const value = new URLSearchParams(window.location.search).get('renderer');
  return value === 'webgl' || value === 'webgpu' ? value : 'auto';
}
