import type { BodySystemId, Structure, SystemsFile } from '@helix/content-schema';
import systemsJson from '../../../content/systems.json';

// The files are validated against the schemas in @helix/content-schema tests,
// so the app only needs their types here (no schema library in the bundle).
export const systems = (systemsJson as unknown as SystemsFile).systems;
export const systemById = new Map(systems.map((s) => [s.id, s]));

export const systemColors = Object.fromEntries(systems.map((s) => [s.id, s.color])) as Record<
  BodySystemId,
  string
>;

export const defaultVisibleSystems: BodySystemId[] = systems
  .filter((s) => s.defaultVisible)
  .map((s) => s.id);

type StructureFile = { structures: Structure[] };
const structuresOf = (module: { default: unknown }) => (module.default as StructureFile).structures;

/**
 * A model set is one body's 3D chunks plus its names and descriptions.
 * Structure content is a separate download (not in the app's first JavaScript file),
 * so a large atlas never slows down the first view.
 */
export const MODEL_SETS = {
  bodyparts3d: {
    manifestUrl: '/models/bodyparts3d/manifest.json',
    loadStructures: () => import('../../../content/structures/bodyparts3d.json').then(structuresOf),
  },
  demo: {
    manifestUrl: '/models/demo/manifest.json',
    loadStructures: () => import('../../../content/structures/demo.json').then(structuresOf),
  },
} as const;
export type ModelSetId = keyof typeof MODEL_SETS;

/** `?models=demo` forces the placeholder shapes; otherwise the real atlas is used. */
export function preferredModelSet(): ModelSetId {
  const value = new URLSearchParams(window.location.search).get('models');
  return value === 'demo' ? 'demo' : 'bodyparts3d';
}

/** Which model set a loaded manifest URL belongs to, or null when it is none of them. */
export function modelSetForUrl(url: string): ModelSetId | null {
  const { pathname } = new URL(url);
  const match = (Object.keys(MODEL_SETS) as ModelSetId[]).find(
    (id) => MODEL_SETS[id].manifestUrl === pathname,
  );
  return match ?? null;
}

/**
 * Placeholder shapes may replace a missing atlas only in development, or in a build made with
 * `VITE_DEMO_FALLBACK=true` (CI). A production build never shows them by accident: it shows an error.
 */
export const demoFallbackAllowed: boolean =
  import.meta.env.DEV || import.meta.env.VITE_DEMO_FALLBACK === 'true';

const REGION_NAMES: Record<Structure['region'], string> = {
  'head-neck': 'Head and neck',
  thorax: 'Thorax',
  abdomen: 'Abdomen',
  pelvis: 'Pelvis',
  'upper-limb': 'Upper limb',
  'lower-limb': 'Lower limb',
  back: 'Back',
  'whole-body': 'Whole body',
};
export const regionName = (region: Structure['region']) => REGION_NAMES[region];
