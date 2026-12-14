import { z } from 'zod';

/**
 * `POST /v2/verify` (#631): check a signed AI for Good Sandbox artefact (a
 * model package or a frozen results snapshot) from OCI or the AI for Good
 * challenge platform, without trusting how it was delivered.
 *
 * The API and the `/verify` page both read this contract.
 */

/** Profile of a frozen, signed leaderboard snapshot (challenge platform, fork PR #113). */
export const RESULTS_SNAPSHOT_PROFILE = 'aiforgood-results-snapshot/0.1' as const;

/**
 * Largest document the endpoint accepts, pasted or fetched: 1 MB. A package or
 * snapshot is a few kilobytes; a large leaderboard snapshot is still far below
 * this. A pasted document also has to fit the API's 1 MiB request body limit.
 */
export const VERIFY_MAX_DOCUMENT_BYTES = 1_000_000;

/** A URL to fetch the artefact from: `https:` only, no credentials, no fragment. */
export const VerifyArtefactUrlSchema = z
  .string()
  .trim()
  .min(1, 'Enter a URL.')
  .max(2048, 'The URL is too long.')
  .pipe(z.url({ protocol: /^https$/, error: 'Enter an https:// URL.' }))
  .refine(
    // `@` before the first `/`, `?` or `#` after the scheme is a user name.
    (value) => !/^[a-z]+:\/\/[^/?#]*@/i.test(value),
    'The URL must not carry a user name or password.',
  );

/**
 * Exactly one of `document` (the artefact's JSON) or `url` (where the issuer
 * serves it). A `url` must be on a trusted issuer's origin; the API checks that
 * against its allowlist, which this schema can't know.
 */
export const VerifyArtefactRequestSchema = z
  .object({
    document: z.record(z.string(), z.unknown()).optional(),
    url: VerifyArtefactUrlSchema.optional(),
  })
  .strict()
  .refine((body) => (body.document === undefined) !== (body.url === undefined), {
    message: 'Send either document or url, not both and not neither.',
  });
export type VerifyArtefactRequest = z.infer<typeof VerifyArtefactRequestSchema>;

export type VerifiedArtefactKind = 'model-package' | 'results-snapshot';

/**
 * What the issuer says about the artefact now, asked at its own URL (the
 * document's `id` plus `package.json` or `snapshot.json`). A signed copy can't
 * revoke itself, so this is how a withdrawal is found.
 *
 * - `published`: the issuer serves it (HTTP 200).
 * - `withdrawn`: the issuer says it was withdrawn (HTTP 410 or `X-Package-Status: withdrawn`).
 * - `not-found`: the issuer no longer serves it (HTTP 404), e.g. a snapshot of a
 *   challenge that is no longer public. Not the same as withdrawn.
 * - `unreachable`: the issuer could not be asked (timeout, network, other status).
 * - `not-checked`: nothing to ask, because the document has no trusted issuer.
 */
export type ArtefactIssuerStatus =
  | 'published'
  | 'withdrawn'
  | 'not-found'
  | 'unreachable'
  | 'not-checked';

/** What a model package pins: the container image and the training dataset manifests. */
export interface ModelPackagePins {
  imageDigest: string | null;
  datasets: Array<{ '@id': string; manifestSha256: string | null }>;
}

/** What a results snapshot pins: the evaluation script and the test annotations it scored against. */
export interface ResultsSnapshotPins {
  evaluationScriptSha256: string | null;
  testAnnotationSha256: string | null;
}

interface VerifyArtefactResultBase {
  /** The signature is good, made by a key of the trusted issuer, and covers this exact document. */
  valid: boolean;
  /** Withdrawn, by the document's own `status` or by its issuer (see `issuerStatus`). */
  revoked: boolean;
  /** Origin of the document's `id`, when that origin is a trusted issuer; null otherwise. */
  issuer: string | null;
  issuerStatus: ArtefactIssuerStatus;
  kid: string | null;
  profile: string | null;
  /** `issuedAt` of a package, `takenAt` of a snapshot, as the document states it. */
  issuedAt: string | null;
  jcsSha256: string | null;
  /** Why it isn't valid, in plain words; empty when valid. */
  reasons: string[];
}

export type VerifyArtefactResult = VerifyArtefactResultBase &
  (
    | { kind: 'model-package'; pins: ModelPackagePins }
    | { kind: 'results-snapshot'; pins: ResultsSnapshotPins }
    | { kind: null; pins: null }
  );
