// Imported first by main.tsx, so it runs before React and the app's own modules are evaluated.
// It starts the default view's downloads (ADR 0007): the manifest and the low-detail chunks of
// the default systems, and the renderer code (already downloading thanks to the modulepreload
// that vite.config.ts writes into index.html). The viewer picks them up when it starts.
// It imports only the small prefetch module, not the 3D engine, so it runs as early as possible.
import { loadRendererCode, prefetchDefaultView } from '@helix/engine/prefetch';
import { MODEL_SETS, defaultVisibleSystems, preferredModelSet } from './content';
import { rendererFromUrl } from './renderer-choice';

// Errors are reported when the viewer creates the renderer.
loadRendererCode(rendererFromUrl()).catch(() => undefined);

prefetchDefaultView({
  manifestUrl: MODEL_SETS[preferredModelSet()].manifestUrl,
  visibleSystems: defaultVisibleSystems,
});
