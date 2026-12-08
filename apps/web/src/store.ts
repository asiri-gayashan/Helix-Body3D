import { create } from 'zustand';
import type { BodySystemId, Structure } from '@helix/content-schema';
import type { RenderBackend, Viewer, ViewerEvent } from '@helix/engine';
import {
  MODEL_SETS,
  defaultVisibleSystems,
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
  downloadedBytes: number;
  allDetailLoaded: boolean;
  error: string | null;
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
export const fallbackManifestUrl = preferred === 'demo' ? undefined : MODEL_SETS.demo.manifestUrl;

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
  downloadedBytes: 0,
  allDetailLoaded: false,
  error: null,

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
        set({ modelSet, availableSystems: ordered(event.systems), dataSources: event.sources });
        const loading =
          modelSet === preferred ? preferredStructures : MODEL_SETS[modelSet].loadStructures();
        loading
          .then((structures) =>
            set({ structures, structureById: new Map(structures.map((s) => [s.id, s])) }),
          )
          .catch((error: unknown) => {
            set({ error: `Names could not load: ${String(error)}` });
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
        set({ error: event.message });
        break;
    }
  },
}));
