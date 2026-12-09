import type { BodySystemId, Structure, SystemsFile } from '@helix/content-schema';
import systemsJson from '../../../content/systems.json';
import defaultSystemsJson from './default-systems.json';

// The files are validated against the schemas in @helix/content-schema tests,
// so the app only needs their types here (no schema library in the bundle).
export const systems = (systemsJson as unknown as SystemsFile).systems;
export const systemById = new Map(systems.map((s) => [s.id, s]));

export const systemColors = Object.fromEntries(systems.map((s) => [s.id, s.color])) as Record<
  BodySystemId,
  string
>;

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
  'hra-female': {
    manifestUrl: '/models/hra-female/manifest.json',
    loadStructures: () => import('../../../content/structures/hra-female.json').then(structuresOf),
  },
  demo: {
    manifestUrl: '/models/demo/manifest.json',
    loadStructures: () => import('../../../content/structures/demo.json').then(structuresOf),
  },
} as const;
export type ModelSetId = keyof typeof MODEL_SETS;

export type Body = 'male' | 'female';

/** The two bodies a visitor can switch between, and the model set that shows each. */
export const BODY_SETS: Record<Body, ModelSetId> = {
  male: 'bodyparts3d',
  female: 'hra-female',
};

/** Which systems open by default: per-set overrides, else the flags in systems.json. */
export function defaultSystemsFor(set: ModelSetId): BodySystemId[] {
  const override = (defaultSystemsJson as Record<string, unknown>)[set];
  if (Array.isArray(override)) {
    return systems.map((s) => s.id).filter((id) => (override as string[]).includes(id));
  }
  return systems.filter((s) => s.defaultVisible).map((s) => s.id);
}

/** Systems drawn see-through, so the parts inside them stay visible (the female skin). */
export const SYSTEM_OPACITY: Partial<Record<ModelSetId, Partial<Record<BodySystemId, number>>>> = {
  'hra-female': { integumentary: 0.3 },
};

/**
 * Parts a full atlas has that the female set lacks (asset-pipeline/reports/hra-female.md).
 * Shown in the "Incomplete model" notice.
 */
export const FEMALE_MISSING: readonly string[] = [
  'Skull and jaw',
  'Ribs and costal cartilages',
  'Collarbone and shoulder blade',
  'Arm, hand and foot bones',
  'Most muscles (only the eye muscles and a thigh muscle)',
  'Stomach, oesophagus and pharynx',
  'Thyroid and adrenal glands',
  'Limb arteries, veins and nerves',
  'Urethra and vulva',
];

/**
 * `?models=demo` forces the placeholder shapes; `?body=female` shows the female body;
 * otherwise the real male atlas is used. The URL is the only place the choice is kept.
 */
export function preferredModelSet(): ModelSetId {
  const params = new URLSearchParams(window.location.search);
  if (params.get('models') === 'demo') return 'demo';
  return params.get('body') === 'female' ? BODY_SETS.female : BODY_SETS.male;
}

/** Writes the chosen body into the URL (and drops `?models=demo`), keeping other parameters. */
export function writeBodyToUrl(body: Body): void {
  const url = new URL(window.location.href);
  url.searchParams.delete('models');
  if (body === 'female') url.searchParams.set('body', 'female');
  else url.searchParams.delete('body');
  if (url.href !== window.location.href) window.history.pushState(null, '', url);
}

/** The body named in the current URL (used when the browser's Back/Forward changes it). */
export function bodyFromUrl(): Body {
  return new URLSearchParams(window.location.search).get('body') === 'female' ? 'female' : 'male';
}

/** The set that is selected before any manifest has loaded. */
export const defaultVisibleSystems: BodySystemId[] = defaultSystemsFor(preferredModelSet());

/**
 * Alternative IDs of merged structures (`aliases` in `<set>.atlas.json`), downloaded only when
 * a search is first used so the first view stays small. A value is the canonical ID, or
 * `{ id, names }` when the pipeline also supplies the old names.
 */
export type AliasValue = string | { id: string; names?: string[] };
const ALIAS_LOADERS: Partial<Record<ModelSetId, () => Promise<Record<string, AliasValue>>>> = {
  bodyparts3d: () =>
    import('../../../content/structures/bodyparts3d.atlas.json').then(
      (m) => m.default.aliases as Record<string, AliasValue>,
    ),
  'hra-female': () =>
    import('../../../content/structures/hra-female.atlas.json').then(
      (m) => m.default.aliases as Record<string, AliasValue>,
    ),
};
export const loadAliases = (set: ModelSetId): Promise<Record<string, AliasValue>> =>
  ALIAS_LOADERS[set]?.() ?? Promise.resolve({});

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
