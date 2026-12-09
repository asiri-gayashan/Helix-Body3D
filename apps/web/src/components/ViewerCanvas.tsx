import { useEffect, useRef } from 'react';
import { createViewer, type RendererPreference, type Viewer } from '@helix/engine';
import { systemColors } from '../content';
import { fallbackManifestUrl, preferredManifestUrl, useAppStore } from '../store';

/** `?renderer=webgl` or `?renderer=webgpu` in the URL forces a renderer; default is auto. */
function rendererFromUrl(): RendererPreference {
  const value = new URLSearchParams(window.location.search).get('renderer');
  return value === 'webgl' || value === 'webgpu' ? value : 'auto';
}

/**
 * Tests read the camera through `window.__helixViewer`. It exists only in dev builds or when
 * the URL has `?test`, so normal visitors never get it.
 */
const exposeViewerForTests =
  import.meta.env.DEV || new URLSearchParams(window.location.search).has('test');

const testWindow = () => window as unknown as { __helixViewer?: Viewer };

/** Mounts the framework-free 3D engine. */
export function ViewerCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** Retry after a failed load starts a new viewer on a new canvas. */
  const attempt = useAppStore((s) => s.attempt);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const store = useAppStore.getState();
    let disposed = false;
    let viewer: Viewer | null = null;

    createViewer({
      canvas,
      manifestUrl: preferredManifestUrl,
      ...(fallbackManifestUrl ? { fallbackManifestUrl } : {}),
      visibleSystems: store.visibleSystems,
      systemColors,
      renderer: rendererFromUrl(),
      onEvent: (event) => useAppStore.getState().handleViewerEvent(event),
    })
      .then((created) => {
        if (disposed) {
          created.dispose();
          return;
        }
        viewer = created;
        if (exposeViewerForTests) testWindow().__helixViewer = created;
        useAppStore.getState().setViewer(created);
      })
      .catch((error: unknown) => {
        useAppStore.getState().handleViewerEvent({
          type: 'error',
          message: `3D could not start: ${error instanceof Error ? error.message : String(error)}`,
          fatal: true,
        });
      });

    return () => {
      disposed = true;
      viewer?.dispose();
      if (exposeViewerForTests && testWindow().__helixViewer === viewer) {
        delete testWindow().__helixViewer;
      }
      useAppStore.getState().setViewer(null);
    };
  }, [attempt]);

  return (
    <canvas
      key={attempt}
      ref={canvasRef}
      className="viewer-canvas"
      aria-label="3D anatomy model. Drag to rotate, scroll or pinch to zoom, tap a structure to select it."
    />
  );
}
