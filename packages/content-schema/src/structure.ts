import { z } from 'zod';

/**
 * Structure IDs (ADR 0008), unique within a model set:
 * - `FMA:<number>`: Foundational Model of Anatomy, no leading zero; preferred whenever the
 *   source gives one.
 * - `UBERON:<7 digits>`: Uberon, when the source has no FMA ID (Human Reference Atlas).
 * - `<set>-<name>`: scoped to one model set, for a part with no usable ontology ID (none, or a
 *   tissue ID shared by several parts): `hra-female-<name>`, and `demo-<name>` for the
 *   placeholder shapes.
 */
export const MODEL_SET_ID_PREFIXES = ['demo', 'hra-female'] as const;

export const StructureIdSchema = z
  .string()
  .regex(
    new RegExp(
      `^(FMA:[1-9]\\d*|UBERON:\\d{7}|(${MODEL_SET_ID_PREFIXES.join('|')})-[a-z0-9]+(-[a-z0-9]+)*)$`,
    ),
    'Use FMA:<number> (no leading zero), UBERON:<7 digits> or <set>-<name> (demo-, hra-female-)',
  );

export const BodySystemIdSchema = z.enum([
  'skeletal',
  'muscular',
  'nervous',
  'cardiovascular',
  'lymphatic',
  'respiratory',
  'digestive',
  'urinary',
  'reproductive',
  'endocrine',
  'integumentary',
  'sense-organs',
]);
export type BodySystemId = z.infer<typeof BodySystemIdSchema>;

export const RegionIdSchema = z.enum([
  'head-neck',
  'thorax',
  'abdomen',
  'pelvis',
  'upper-limb',
  'lower-limb',
  'back',
  'whole-body',
]);
export type RegionId = z.infer<typeof RegionIdSchema>;

export const SourceSchema = z.object({
  title: z.string().min(1),
  url: z.url().optional(),
  page: z.string().optional(),
});

/**
 * Every fact must be signed off by the human anatomy expert before release.
 * Agents may only create `draft` entries.
 */
export const ReviewSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('draft') }),
  z.object({
    status: z.literal('approved'),
    reviewer: z.string().min(1),
    date: z.iso.date(),
  }),
]);

export const StructureSchema = z
  .object({
    id: StructureIdSchema,
    names: z.object({
      en: z.string().min(1),
      /** Terminologia Anatomica 2 name. Optional while draft; required for release. */
      la: z.string().min(1).optional(),
    }),
    system: BodySystemIdSchema,
    region: RegionIdSchema,
    /** Optional while draft; required for release. */
    description: z.string().min(1).max(600).optional(),
    sources: z.array(SourceSchema),
    review: ReviewSchema,
  })
  /** "Latin name and description required for release": an approved entry must have both. */
  .superRefine((structure, ctx) => {
    if (structure.review.status !== 'approved') return;
    if (!structure.names.la) {
      ctx.addIssue({
        code: 'custom',
        path: ['names', 'la'],
        message: 'An approved structure needs a Latin name',
      });
    }
    if (!structure.description) {
      ctx.addIssue({
        code: 'custom',
        path: ['description'],
        message: 'An approved structure needs a description',
      });
    }
  });
export type Structure = z.infer<typeof StructureSchema>;

export const StructureFileSchema = z.object({
  structures: z.array(StructureSchema),
});

export const SystemsFileSchema = z.object({
  systems: z.array(
    z.object({
      id: BodySystemIdSchema,
      name: z.string().min(1),
      color: z.string().regex(/^#[0-9a-f]{6}$/i),
      defaultVisible: z.boolean(),
    }),
  ),
});
export type SystemsFile = z.infer<typeof SystemsFileSchema>;

/** Throws a readable error when two structures share an ID. */
export function assertUniqueIds(structures: readonly Structure[]): void {
  const seen = new Set<string>();
  for (const s of structures) {
    if (seen.has(s.id)) throw new Error(`Duplicate structure id: ${s.id}`);
    seen.add(s.id);
  }
}

/**
 * Content may only be released when the anatomy expert approved it, it cites a source,
 * and it has a Latin name and a description.
 */
export function releaseBlockers(structures: readonly Structure[]): string[] {
  const problems: string[] = [];
  for (const s of structures) {
    if (s.review.status !== 'approved')
      problems.push(`${s.id}: not approved by the anatomy expert`);
    if (s.sources.length === 0) problems.push(`${s.id}: no source cited`);
    if (!s.names.la) problems.push(`${s.id}: no Latin name`);
    if (!s.description) problems.push(`${s.id}: no description`);
  }
  return problems;
}
