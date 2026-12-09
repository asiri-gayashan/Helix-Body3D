import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const source = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/**
 * Starts two downloads from index.html (ADR 0007) while the app's JavaScript is still
 * downloading, instead of after it has run:
 * - the asset manifest of the model set the app will open (`?models=demo` or the atlas; the
 *   same choice as `preferredModelSet` in src/content.ts). Measured: without it the full view
 *   is about 65 ms later on normal 4G and 280 ms later on slow 4G;
 * - the renderer chunk: a dynamic import only starts once the whole entry file has been
 *   evaluated, which on a phone is hundreds of milliseconds later.
 *
 * The inline script makes the same choice as `loadRendererCode` in
 * packages/engine/src/renderer.ts, so a device still downloads only one renderer (ADR 0002);
 * if the two ever disagree, the cost is one wasted download, not a wrong renderer.
 */
function preloadStartUp(): Plugin {
  let base = '/';
  return {
    name: 'helix-preload-start-up',
    apply: 'build',
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        const fileOf = (name: string) =>
          Object.values(ctx.bundle ?? {}).find(
            (out) => out.type === 'chunk' && out.facadeModuleId?.endsWith(`/three/build/${name}`),
          )?.fileName;
        const webgl = fileOf('three.module.js');
        const webgpu = fileOf('three.webgpu.js');
        if (!webgl || !webgpu) return [];
        // Same URLs as Vite's own asset links, so a non-root `base` keeps working.
        const [gl, gpu] = [JSON.stringify(base + webgl), JSON.stringify(base + webgpu)];
        return [
          {
            tag: 'script',
            // After <meta charset>; it still runs before the (deferred) entry module.
            injectTo: 'head',
            children:
              `(function(){var q=new URLSearchParams(location.search),p=q.get('renderer');` +
              `function k(r,f,a){var l=document.createElement('link');l.rel=r;` +
              `l.crossOrigin='';l.href=f;if(a)l.as=a;document.head.appendChild(l)}` +
              `function m(f){k('modulepreload',f)}` +
              `k('preload',${JSON.stringify(base + 'models/')}+(q.get('models')==='demo'?'demo':'bodyparts3d')+'/manifest.json','fetch');` +
              `var g=navigator.gpu;if(p==='webgl'||!g)return m(${gl});` +
              `g.requestAdapter().then(function(a){m(a?${gpu}:${gl})},function(){m(${gl})})})();`,
          },
        ];
      },
    },
  };
}

export default defineConfig(({ command }) => ({
  plugins: [react(), preloadStartUp()],
  // In dev, read the workspace packages from source so engine edits reload instantly.
  // Production builds use the packages' built output, exactly as CI checks it.
  resolve:
    command === 'serve'
      ? {
          // Exact matches: a plain '@helix/engine' key would also rewrite '@helix/engine/prefetch'
          // to '.../index.ts/prefetch'. Both entries read source, so there is one prefetch map.
          alias: [
            {
              find: /^@helix\/engine\/prefetch$/,
              replacement: source('../../packages/engine/src/prefetch.ts'),
            },
            { find: /^@helix\/engine$/, replacement: source('../../packages/engine/src/index.ts') },
            {
              find: /^@helix\/content-schema$/,
              replacement: source('../../packages/content-schema/src/index.ts'),
            },
          ],
        }
      : {},
  build: {
    target: 'es2022',
    sourcemap: true,
    // Lets tests/perf/check-budgets.mjs sum only the files a visitor really downloads.
    manifest: true,
    // Real size limits are enforced by tests/perf/budgets.json (gzip), not Vite's warning.
    chunkSizeWarningLimit: 700,
  },
  server: {
    port: 5173,
  },
}));
