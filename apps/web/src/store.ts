import { create } from 'zustand';
import type { BodySystemId, Structure } from '@helix/content-schema';
import type { RenderBackend, Viewer, ViewerEvent } from '@helix/engine';
import {
  MODEL_SETS,
  BODY_SETS,
  defaultSystemsFor,
  demoFallbackAllowed,
  modelSetForUrl,
  preferredModelSet,
  systems,
  writeBodyToUrl,
  bodyFromUrl,
  type Body,
  type ModelSetId,
} from './content';

interface AppState {
  /** The model set asked for (from the URL or the Male / Female switch). */
  requestedSet: ModelSetId;
  viewer: Viewer | null;
  /** The model set the viewer is showing; known once its manifest has loaded. */
  modelSet: ModelSetId | null;
  structures: Structure[];
  structureById: Map<string, Structure>;
  backend: RenderBackend | null;
  /** Systems that have 3D data in the manifest. */
  availableSystems: BodySystemId[];
  visibleSystems: BodySystemId[];
  selectedId: string | null;
  dataSources: string[];
  previewMs: number | null;
  interactiveMs: number | null;
  /** When every low-detail chunk of the visible systems was on screen. */
  lod0CompleteMs: number | null;
  downloadedBytes: number;
  allDetailLoaded: boolean;
  error: string | null;
  /** The 3D data could not load at all; the app shows a Retry button. */
  fatalError: string | null;
  /** Names and descriptions load separately from the 3D data. */
  structuresStatus: 'loading' | 'loaded' | 'failed';
  /** Changes on Retry; the 3D view restarts when it changes. */
  attempt: number;
  retry: () => void;
  /** Switches the body: the viewer is disposed and recreated with the other model set. */
  switchBody: (body: Body) => void;
  /** Tries the names download again after it failed. */
  reloadNames: () => void;
  setViewer: (viewer: Viewer | null) => void;
  toggleSystem: (system: BodySystemId) => void;
  showSystem: (system: BodySystemId) => void;
  handleViewerEvent: (event: ViewerEvent) => void;
}

const preferred = preferredModelSet();
/** Names for the set being loaded; started right away, in parallel with the 3D data. */
let pendingNames: {
  set: ModelSetId;
  promise: ReturnType<(typeof MODEL_SETS)[ModelSetId]['loadStructures']>;
};
function startNames(set: ModelSetId): void {
  const promise = MODEL_SETS[set].loadStructures();
  // Errors are reported when the manifest event uses this promise; avoid an unhandled warning.
  promise.catch(() => undefined);
  pendingNames = { set, promise };
}
startNames(preferred);

/** Keeps systems in the order of systems.json, which is also the loading priority. */
const ordered = (list: BodySystemId[]) =>
  systems.map((s) => s.id).filter((id) => list.includes(id));

/** The manifest to load for a set, and the demo fallback where the build allows one. */
export const manifestUrlFor = (set: ModelSetId): string => MODEL_SETS[set].manifestUrl;
export const fallbackManifestUrlFor = (set: ModelSetId): string | undefined =>
  set === 'demo' || !demoFallbackAllowed ? undefined : MODEL_SETS.demo.manifestUrl;

export const useAppStore = create<AppState>((set, get) => ({
  requestedSet: preferred,
  viewer: null,
  modelSet: null,
  structures: [],
  structureById: new Map(),
  backend: null,
  availableSystems: [],
  visibleSystems: defaultSystemsFor(preferred),
  selectedId: null,
  dataSources: [],
  previewMs: null,
  interactiveMs: null,
  lod0CompleteMs: null,
  downloadedBytes: 0,
  allDetailLoaded: false,
  error: null,
  fatalError: null,
  structuresStatus: 'loading',
  attempt: 0,

  retry: () =>
    set((state) => ({
      error: null,
      fatalError: null,
      attempt: state.attempt + 1,
      interactiveMs: null,
      lod0CompleteMs: null,
      downloadedBytes: 0,
      allDetailLoaded: false,
      modelSet: null,
      availableSystems: [],
    })),

  reloadNames: () => {
    const { modelSet } = get();
    if (!modelSet) return;
    set({ structuresStatus: 'loading', error: null });
    MODEL_SETS[modelSet]
      .loadStructures()
      .then((structures) =>
        set({
          structures,
          structureById: new Map(structures.map((s) => [s.id, s])),
          structuresStatus: 'loaded',
        }),
      )
      .catch((error: unknown) => {
        set({ error: `Names could not load: ${String(error)}`, structuresStatus: 'failed' });
      });
  },

  switchBody: (body) => {
    const target = BODY_SETS[body];
    if (get().requestedSet === target) return;
    writeBodyToUrl(body);
    // Loading marks start again for the new body.
    delete document.documentElement.dataset['interactive'];
    delete document.documentElement.dataset['lod0Complete'];
    startNames(target);
    set((state) => ({
      requestedSet: target,
      attempt: state.attempt + 1,
      viewer: null,
      modelSet: null,
      structures: [],
      structureById: new Map(),
      availableSystems: [],
      visibleSystems: defaultSystemsFor(target),
      selectedId: null,
      dataSources: [],
      previewMs: null,
      interactiveMs: null,
      lod0CompleteMs: null,
      downloadedBytes: 0,
      allDetailLoaded: false,
      error: null,
      fatalError: null,
      structuresStatus: 'loading',
    }));
  },

  setViewer: (viewer) => set({ viewer }),

  toggleSystem: (system) => {
    const { visibleSystems, viewer } = get();
    const next = visibleSystems.includes(system)
      ? visibleSystems.filter((s) => s !== system)
      : ordered([...visibleSystems, system]);
    set({ visibleSystems: next, allDetailLoaded: false });
    viewer?.setVisibleSystems(next);
  },

  showSystem: (system) => {
    if (!get().visibleSystems.includes(system)) get().toggleSystem(system);
  },

  handleViewerEvent: (event) => {
    switch (event.type) {
      case 'backend':
        set({ backend: event.backend });
        break;
      case 'manifest': {
        const modelSet = modelSetForUrl(event.url);
        if (!modelSet) {
          set({ error: `Unknown model set: ${event.url}`, fatalError: `Unknown model set` });
          break;
        }
        set({ structuresStatus: 'loading' });
        set({ modelSet, availableSystems: ordered(event.systems), dataSources: event.sources });
        const loading =
          pendingNames.set === modelSet
            ? pendingNames.promise
            : MODEL_SETS[modelSet].loadStructures();
        loading
          .then((structures) =>
            set({
              structures,
              structureById: new Map(structures.map((s) => [s.id, s])),
              structuresStatus: 'loaded',
            }),
          )
          .catch((error: unknown) => {
            set({ error: `Names could not load: ${String(error)}`, structuresStatus: 'failed' });
          });
        break;
      }
      case 'interactive': {
        const preview = performance.getEntriesByName('preview-visible')[0];
        set({ interactiveMs: event.ms, previewMs: preview ? Math.round(preview.startTime) : null });
        performance.mark('model-interactive');
        document.documentElement.dataset['interactive'] = 'true';
        document.getElementById('preview')?.classList.add('hidden');
        break;
      }
      case 'lod0-complete':
        set({ lod0CompleteMs: event.ms });
        performance.mark('model-lod0-complete');
        document.documentElement.dataset['lod0Complete'] = 'true';
        break;
      case 'chunk-loaded':
        set((state) => ({ downloadedBytes: state.downloadedBytes + event.bytes }));
        break;
      case 'idle':
        set({ allDetailLoaded: true });
        break;
      case 'select':
        set({ selectedId: event.structureId });
        break;
      case 'error':
        console.error('[viewer]', event.message);
        set({ error: event.message, ...(event.fatal ? { fatalError: event.message } : {}) });
        break;
    }
  },
}));

// Browser Back/Forward: follow the body named in the URL.
window.addEventListener('popstate', () => {
  if (new URLSearchParams(window.location.search).get('models') === 'demo') return;
  useAppStore.getState().switchBody(bodyFromUrl());
});
