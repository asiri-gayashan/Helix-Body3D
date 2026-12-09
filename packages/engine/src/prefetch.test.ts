import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssetManifest, Chunk } from '@helix/content-schema';
import { prefetchDefaultView, takePrefetched } from './prefetch.js';

const chunk = (id: string, system: Chunk['system'], lod: 0 | 1): Chunk => ({
  id,
  url: `${id}.glb`,
  bytes: 100,
  sha256: 'a'.repeat(64),
  system,
  region: 'whole-body',
  lod,
  structures: ['demo-x'],
});

const manifest: AssetManifest = {
  schemaVersion: 1,
  generatedAt: '2026-12-09T00:00:00.000Z',
  sources: ['test'],
  chunks: [
    chunk('bones-lod0', 'skeletal', 0),
    chunk('bones-lod1', 'skeletal', 1),
    chunk('organs-lod0', 'digestive', 0),
  ],
};

const base = 'https://app.example/';
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('prefetchDefaultView', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.stubGlobal('window', { location: { href: base } });
    fetchMock = vi.fn((url: URL | string) =>
      Promise.resolve(
        String(url).endsWith('manifest.json')
          ? new Response(JSON.stringify(manifest))
          : new Response(new ArrayBuffer(8)),
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('downloads the manifest, then only the low-detail chunks of the visible systems', async () => {
    prefetchDefaultView({ manifestUrl: '/models/x/manifest.json', visibleSystems: ['skeletal'] });
    await flush();
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      `${base}models/x/manifest.json`,
      `${base}models/x/bones-lod0.glb`,
    ]);
    // Clean up for the next test.
    takePrefetched(`${base}models/x/manifest.json`);
    takePrefetched(`${base}models/x/bones-lod0.glb`);
  });

  it('hands each download to the viewer once, with a readable manifest body', async () => {
    prefetchDefaultView({ manifestUrl: '/models/x/manifest.json', visibleSystems: ['skeletal'] });
    await flush();
    const manifestResponse = takePrefetched(`${base}models/x/manifest.json`);
    expect(manifestResponse).toBeDefined();
    expect(((await manifestResponse!.then((r) => r.json())) as AssetManifest).chunks).toHaveLength(
      3,
    );
    expect(takePrefetched(`${base}models/x/manifest.json`)).toBeUndefined();
    expect(takePrefetched(`${base}models/x/bones-lod0.glb`)).toBeDefined();
    expect(takePrefetched(`${base}models/x/bones-lod0.glb`)).toBeUndefined();
  });

  it('starts no chunk downloads when the manifest is missing', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response('not found', { status: 404 })));
    prefetchDefaultView({ manifestUrl: '/models/x/manifest.json', visibleSystems: ['skeletal'] });
    await flush();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // The viewer still gets the 404 and reports it (or uses its fallback).
    expect((await takePrefetched(`${base}models/x/manifest.json`))?.status).toBe(404);
  });
});
