import { z } from 'zod';

/**
 * The AI for Good Sandbox model package, profile
 * `aiforgood-sandbox-model-package/0.1` (ADR-0023, amended in #629; #630).
 *
 * One contract for every platform that issues packages in this profile: the
 * AI for Good challenge platform (the EvalAI fork, the first implementation)
 * and OCI (#586). Field names follow what the fork emits, which wins over
 * ADR-0023 where the two differ. This schema is normative; the JSON Schema
 * generated from it (`schemas/sandbox-model-package-0.1.schema.json`) is what
 * partners validate against.
 *
 * Objects are not strict: a verifier must accept a package that carries a
 * member this version doesn't know, because the signature covers it anyway.
 */

export const SANDBOX_MODEL_PACKAGE_PROFILE = 'aiforgood-sandbox-model-package/0.1' as const;

const Sha256HexSchema = z.string().regex(/^[0-9a-f]{64}$/, 'lowercase hex SHA-256');
const ImageDigestSchema = z.string().regex(/^sha256:[0-9a-f]{64}$/, 'sha256:<64 hex>');
const IsoDateTimeSchema = z.iso.datetime({ offset: true });

/** `signature` member: a compact JWS over the RFC 8785 form of the package without it. */
export const SandboxSignatureSchema = z.object({
  alg: z.literal('ES256'),
  kid: z.string().min(1),
  jws: z
    .string()
    .regex(
      /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/,
      'compact JWS (three base64url parts)',
    ),
  jcs_sha256: Sha256HexSchema,
});
export type SandboxSignature = z.infer<typeof SandboxSignatureSchema>;

export const SandboxModelPackageStatusSchema = z.enum(['published', 'withdrawn']);
export type SandboxModelPackageStatus = z.infer<typeof SandboxModelPackageStatusSchema>;

export const SandboxModelSectionSchema = z.object({
  name: z.string().min(1),
  version: z.string().min(1),
  summary: z.string(),
  artefactRef: z.url(),
  challenge: z.object({
    id: z.union([z.string(), z.number().int()]),
    title: z.string(),
    url: z.url(),
  }),
  team: z.string(),
});

export const SandboxRuntimeSectionSchema = z.object({
  /** Required by the issuer when the evaluation ran a container; null otherwise. */
  imageDigest: ImageDigestSchema.nullable(),
  cpu: z.number().nonnegative().nullable(),
  memoryMb: z.number().int().nonnegative().nullable(),
  gpu: z.union([z.number().nonnegative(), z.string()]).nullable(),
  sbomRef: z.url().nullable(),
});

export const SandboxInterfacesSectionSchema = z.object({
  /** URL or free text. */
  ioSchemaRef: z.string().nullable(),
  /** The challenge's submission guidelines, cut to 500 characters; null when it has none. */
  submissionFormat: z.string().nullable(),
});

export const SandboxTrainingDatasetRefSchema = z.object({
  /** The dataset's Croissant `@id`. */
  '@id': z.string().min(1),
  /** Null when the provider gave no manifest digest. */
  manifestSha256: Sha256HexSchema.nullable(),
});

export const SandboxEvaluationDatasetRefSchema = z.object({
  phase: z.string(),
  datasetSplit: z.string(),
  testAnnotationSha256: Sha256HexSchema.nullable(),
});

export const SandboxDataAndLineageSectionSchema = z.object({
  trainingDatasets: z.array(SandboxTrainingDatasetRefSchema),
  evaluationDatasets: z.array(SandboxEvaluationDatasetRefSchema),
});

export const SandboxRightsAndTrustSectionSchema = z.object({
  /** SPDX licence identifier. */
  licence: z.string().min(1),
  provider: z.string(),
  signedBy: z.string(),
  /** Informative only: a verifier takes the JWKS from the issuer's origin, never from here. */
  jwks: z.url().optional(),
});

/** One public leaderboard row of the package's submission. */
export const SandboxAssuranceResultSchema = z.object({
  phase: z.string(),
  datasetSplit: z.string(),
  phaseSplitId: z.union([z.string(), z.number().int()]),
  /** The leaderboard's metric names, in its order. */
  labels: z.array(z.string()),
  /** Metric name → score as the leaderboard holds it. */
  values: z.record(z.string(), z.union([z.number(), z.string(), z.null()])),
  rank: z.number().int().positive().nullable(),
  scoredAt: IsoDateTimeSchema.nullable(),
  evaluationScriptSha256: Sha256HexSchema.nullable(),
  testAnnotationSha256: Sha256HexSchema.nullable(),
  submissionId: z.union([z.string(), z.number().int()]),
});

export type SandboxAssuranceResult = z.infer<typeof SandboxAssuranceResultSchema>;

export const SandboxAssuranceSectionSchema = z.object({
  /**
   * How the scores were produced. Free text in 0.1, so a new route doesn't
   * break verification; a later profile version may close the list.
   */
  route: z
    .string()
    .min(1)
    .meta({
      description:
        'How the scores were produced. Free text in profile 0.1. Known values: "evalai-worker" and "remote-worker" (AI for Good challenge platform), "oci-sealed" (OCI). A host may set another value.',
      examples: ['evalai-worker', 'remote-worker', 'oci-sealed'],
    }),
  results: z.array(SandboxAssuranceResultSchema),
  /** True while the challenge has not ended (ADR-0019 D5). */
  provisional: z.boolean(),
});

/** The platform evaluates and attests; it doesn't operate the model (ADR-0023 D2). */
export const SandboxOperationsSectionSchema = z.object({
  deployment: z.url().nullable(),
  monitoring: z.url().nullable(),
  note: z.string(),
});

export const SandboxSovereigntySectionSchema = z.object({
  jurisdictions: z.array(z.string()),
  transferLimits: z.string().nullable(),
});

/** The package as rendered, before it is signed. */
export const UnsignedSandboxModelPackageSchema = z.object({
  profile: z.literal(SANDBOX_MODEL_PACKAGE_PROFILE),
  '@context': z.record(z.string(), z.string()),
  '@type': z.literal('SoftwareApplication'),
  id: z.url(),
  status: SandboxModelPackageStatusSchema,
  issuedAt: IsoDateTimeSchema,
  model: SandboxModelSectionSchema,
  runtime: SandboxRuntimeSectionSchema,
  interfaces: SandboxInterfacesSectionSchema,
  dataAndLineage: SandboxDataAndLineageSectionSchema,
  rightsAndTrust: SandboxRightsAndTrustSectionSchema,
  assurance: SandboxAssuranceSectionSchema,
  operations: SandboxOperationsSectionSchema,
  sovereignty: SandboxSovereigntySectionSchema,
});
export type UnsignedSandboxModelPackage = z.infer<typeof UnsignedSandboxModelPackageSchema>;

export const SandboxModelPackageSchema = UnsignedSandboxModelPackageSchema.extend({
  signature: SandboxSignatureSchema,
}).meta({
  $id: 'https://oci.ai4h.net/schemas/sandbox-model-package-0.1.schema.json',
  title: 'AI for Good Sandbox model package (aiforgood-sandbox-model-package/0.1)',
  description:
    'A signed model package in the AI for Good Sandbox profile. The signature is an ES256 compact JWS over the RFC 8785 canonical form of the package without its signature member.',
});
export type SandboxModelPackage = z.infer<typeof SandboxModelPackageSchema>;

/** The eight sections, in the order ADR-0023 lists them. */
export const SANDBOX_MODEL_PACKAGE_SECTIONS = [
  'model',
  'runtime',
  'interfaces',
  'dataAndLineage',
  'rightsAndTrust',
  'assurance',
  'operations',
  'sovereignty',
] as const satisfies readonly (keyof UnsignedSandboxModelPackage)[];

/** JSON Schema (draft 2020-12) generated from the Zod schema; committed under `schemas/`. */
export function sandboxModelPackageJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(SandboxModelPackageSchema, { io: 'input' }) as Record<string, unknown>;
}
