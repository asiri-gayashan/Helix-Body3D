import type { AssetManifest, BodySystemId } from '@helix/content-schema';
import { planLoadOrder } from './load-plan.js';

export { loadRendererCode } from './renderer.js';

/**
 * Downloads started before the viewer exists, keyed by absolute URL. Each response can be
 * read once, so the viewer takes it out of the map; a second viewer (Retry) fetches again.
 */
const started = new Map<string, Promise<Response>>();

/** Records a started download, so the viewer waits for it instead of fetching again. */
function register(url: string, response: Promise<Response>): void {
  started.set(url, response);
  // An error is reported when the viewer awaits the response; avoid an unhandled warning here.
  response.catch(() => undefined);
}

/** The download started earlier for this URL, if any (only once per URL). */
export function takePrefetched(url: string): Promise<Response> | undefined {
  const response = started.get(url);
  started.delete(url);
  return response;
}

export interface PrefetchOptions {
  /** The manifest URL the viewer will be given (relative URLs resolve against the page). */
  manifestUrl: string;
  /** Systems shown first, as given to the viewer. */
  visibleSystems: readonly BodySystemId[];
}

/**
 * Starts downloading the default view: the manifest, then every low-detail chunk of the visible
 * systems (ADR 0007). Call it as the app's JavaScript starts, before the UI renders; the
 * viewer created later picks the downloads up instead of starting them after the renderer
 * and the UI are ready. Nothing breaks when it fails: the viewer gets the failed response
 * and reports it (or uses its fallback manifest).
 */
export function prefetchDefaultView(options: PrefetchOptions): void {
  const manifestUrl = new URL(options.manifestUrl, window.location.href);
  const registerChunks = (manifest: AssetManifest | null): void => {
    if (manifest?.schemaVersion !== 1 || !Array.isArray(manifest.chunks)) return;
    const plan = planLoadOrder(manifest, {
      visibleSystems: options.visibleSystems,
      loaded: new Set(),
      // Low detail only: detailed chunks wait for idle time, as before.
      saveData: true,
    });
    for (const chunk of plan) {
      const url = new URL(chunk.url, manifestUrl).href;
      register(url, fetch(url));
    }
  };

  // The viewer gets the manifest only after the chunk downloads are registered, so it never
  // starts a second download of a chunk that is about to be prefetched.
  register(
    manifestUrl.href,
    fetch(manifestUrl).then(async (response) => {
      const forViewer = response.clone();
      if (response.ok) {
        registerChunks(await (response.json() as Promise<AssetManifest>).catch(() => null));
      }
      return forViewer;
    }),
  );
}
