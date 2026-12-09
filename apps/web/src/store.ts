import { create } from 'zustand';
import type { BodySystemId, Structure } from '@helix/content-schema';
import type { RenderBackend, Viewer, ViewerEvent } from '@helix/engine';
import {
  MODEL_SETS,
  defaultVisibleSystems,
  demoFallbackAllowed,
  modelSetForUrl,
  preferredModelSet,
  systems,
  type ModelSetId,
} from './content';

interface AppState {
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
  /** Tries the names download again after it failed. */
  reloadNames: () => void;
  setViewer: (viewer: Viewer | null) => void;
  toggleSystem: (system: BodySystemId) => void;
  showSystem: (system: BodySystemId) => void;
  handleViewerEvent: (event: ViewerEvent) => void;
}

const preferred = preferredModelSet();
/** Start downloading names and descriptions right away, in parallel with the 3D data. */
const preferredStructures = MODEL_SETS[preferred].loadStructures();
// Errors are reported when the manifest event uses this promise; avoid an unhandled warning.
preferredStructures.catch(() => undefined);

/** Keeps systems in the order of systems.json, which is also the loading priority. */
const ordered = (list: BodySystemId[]) =>
  systems.map((s) => s.id).filter((id) => list.includes(id));

export const preferredManifestUrl = MODEL_SETS[preferred].manifestUrl;
export const fallbackManifestUrl =
  preferred === 'demo' || !demoFallbackAllowed ? undefined : MODEL_SETS.demo.manifestUrl;

export const useAppStore = create<AppState>((set, get) => ({
  viewer: null,
  modelSet: null,
  structures: [],
  structureById: new Map(),
  backend: null,
  availableSystems: [],
  visibleSystems: defaultVisibleSystems,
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
          modelSet === preferred ? preferredStructures : MODEL_SETS[modelSet].loadStructures();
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
