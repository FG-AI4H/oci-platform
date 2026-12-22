import { createHash } from 'node:crypto';
import { canonicalize } from '@oci/audit';
import {
  SANDBOX_MODEL_PACKAGE_PROFILE,
  type ModelCardIoSchema,
  type SandboxAssuranceResult,
  type ModelCardRuntime,
  type UnsignedSandboxModelPackage,
} from '@oci/shared-types';
import type { DatasetReferenceFacts } from '../../catalog/catalog.service.js';
import type {
  ModelCardPackageEvidence,
  ModelCardPackageResult,
} from '../../evaluation/model-card-evidence.js';
import type { ModelCardWithRefs } from '../prediction.repository.js';

/**
 * The AI for Good Sandbox model package of a model card (#586, ADR-0023):
 * a rendering of the canonical card, not a second record.
 *
 * Pure and deterministic: the same card, evidence, dataset facts and
 * `issuedAt` give the same bytes. A package is rendered once, when it is
 * issued, then signed and stored as issued (`ModelCardPackage`): the
 * endpoint serves the stored document, so the hash written to the audit chain
 * (ADR-0023 D7) keeps matching what is served.
 *
 * Field names are the #630 contract's. Where the platform has something the
 * profile has no member for, it adds a member: the profile's objects are open,
 * and the signature covers every member. Those are `version` on a training
 * dataset, `undisclosedTrainingDatasets`, `provisionalResults`, the
 * `evaluationRoute`, `mode` and `imageDigest` of a result, and the dataset
 * terms sovereignty was derived from (`derivedFrom`).
 */

export const PLATFORM_NAME = 'OCI Platform';

const PACKAGE_CONTEXT = {
  '@vocab': 'https://schema.org/',
  cr: 'http://mlcommons.org/croissant/',
} as const;

const OPERATIONS_NOTE =
  'Operated by the provider. The OCI Platform evaluates and attests; it does not host, deploy or monitor the model.';

/** A card field the package cannot do without, named as the card names it. */
export type ModelCardPackageGap =
  | 'artefactRef'
  | 'licence'
  | 'imageDigest'
  | 'imageDigestUnmatched';

/**
 * What the card lacks for its package to be issued. `imageDigest` is needed
 * only when a linked submission ran a container (ADR-0023 D1), so that the
 * package pins what was evaluated, and it must then be the digest of one of
 * those runs (`imageDigestUnmatched` otherwise): a signature pinning an image
 * the results were not measured on would be a false claim.
 */
export function modelCardPackageGaps(
  card: Pick<ModelCardWithRefs, 'artefactRef' | 'licence' | 'imageDigest'>,
  evidence: Pick<ModelCardPackageEvidence, 'ranContainer' | 'containerImageDigests'>,
): ModelCardPackageGap[] {
  const gaps: ModelCardPackageGap[] = [];
  if (!card.artefactRef) gaps.push('artefactRef');
  if (!card.licence) gaps.push('licence');
  if (evidence.ranContainer) {
    if (!card.imageDigest) gaps.push('imageDigest');
    else if (!evidence.containerImageDigests.includes(card.imageDigest)) {
      gaps.push('imageDigestUnmatched');
    }
  }
  return gaps;
}

/**
 * The package as this platform renders it: the #630 contract, plus the
 * members named in the header above.
 */
export type RenderedSandboxModelPackage = Omit<UnsignedSandboxModelPackage, 'assurance'> & {
  assurance: UnsignedSandboxModelPackage['assurance'] & {
    provisionalResults: SandboxAssuranceResult[];
  };
} & Record<string, unknown>;

export interface SandboxModelPackageInput {
  card: ModelCardWithRefs;
  evidence: ModelCardPackageEvidence;
  /**
   * Facts of the catalogue datasets the card declares, as an **anonymous**
   * reader may see them: the package is one public document, the same for
   * every reader. A dataset missing here is not named in the package.
   */
  datasets: ReadonlyMap<string, DatasetReferenceFacts>;
  /** Public origin of the platform's API, e.g. `https://oci.ai4h.net`. */
  origin: string;
  status: 'published' | 'withdrawn';
  issuedAt: Date;
}

/**
 * Render the unsigned package. The caller checks `modelCardPackageGaps`
 * first: a card with gaps has no package.
 */
export function renderSandboxModelPackage(
  input: SandboxModelPackageInput,
): RenderedSandboxModelPackage {
  const { card, evidence, datasets, origin } = input;
  const published = evidence.results.filter((r) => r.standing === 'PUBLISHED');
  const provisional = evidence.results.filter((r) => r.standing === 'PROVISIONAL');

  const training = card.datasetRefs.filter((r) => r.role === 'TRAINING');
  const trainingDatasets: Array<
    Record<string, unknown> & { '@id': string; manifestSha256: string | null }
  > = [];
  let undisclosed = 0;
  for (const ref of training) {
    if (ref.datasetSlug === null) {
      if (ref.externalUrl) {
        trainingDatasets.push({ '@id': ref.externalUrl, manifestSha256: ref.manifestSha256 });
      }
      continue;
    }
    if (!datasets.has(ref.datasetSlug)) {
      undisclosed += 1;
      continue;
    }
    trainingDatasets.push({
      '@id': catalogueDatasetId(origin, ref.datasetSlug),
      manifestSha256: ref.manifestSha256,
      version: ref.manifestVersion,
    });
  }

  const challengeFrom = published[0] ?? provisional[0];
  const challenge = challengeFrom
    ? {
        id: challengeFrom.taskSlug,
        title: challengeFrom.taskName,
        url: `${origin}/evaluation/${challengeFrom.taskSlug}`,
      }
    : {
        id: 'oci-model-catalogue',
        title: `${PLATFORM_NAME} model catalogue`,
        url: `${origin}/models/${card.slug}`,
      };

  const runtime = (card.runtime ?? null) as ModelCardRuntime | null;
  // Results from APPROVED route versions only (ADR-0023 D3). Those of route
  // versions still under review are listed apart, never as evidence, and
  // `provisional` says there are some.
  const assurance = {
    route: assuranceRoute(evidence.results),
    results: published.map(assuranceResult),
    provisionalResults: provisional.map(assuranceResult),
    provisional: provisional.length > 0,
  };
  const sovereignty = deriveSovereignty(card, datasets, origin);

  return {
    profile: SANDBOX_MODEL_PACKAGE_PROFILE,
    '@context': { ...PACKAGE_CONTEXT },
    '@type': 'SoftwareApplication',
    // Ends in `/`, with the package at `<id>package.json`: the issuer layout
    // verifiers ask for the status at, as on the challenge platform.
    id: `${origin}/v2/prediction/model-cards/${card.slug}/`,
    status: input.status,
    issuedAt: input.issuedAt.toISOString(),
    model: {
      name: card.slug,
      version: card.versionMajorMinorPatch,
      summary: card.clinicalSummary ?? card.architectureSummary,
      artefactRef: card.artefactRef ?? '',
      challenge,
      team: card.modelDeveloper ?? '',
    },
    runtime: {
      imageDigest: card.imageDigest,
      cpu: runtime?.cpu ?? null,
      memoryMb: runtime?.memoryMb ?? null,
      gpu: runtime?.gpu ?? null,
      sbomRef: card.sbomRef,
    },
    interfaces: {
      ioSchemaRef: ioSchemaRef(card.ioSchema as ModelCardIoSchema | null, card.slug, origin),
      submissionFormat: null,
    },
    dataAndLineage: {
      trainingDatasets,
      ...(undisclosed > 0 ? { undisclosedTrainingDatasets: undisclosed } : {}),
      evaluationDatasets: evaluationDatasets(evidence.results),
    },
    rightsAndTrust: {
      licence: card.licence ?? '',
      provider: card.modelDeveloper ?? '',
      signedBy: PLATFORM_NAME,
      jwks: `${origin}/.well-known/jwks.json`,
    },
    assurance,
    operations: { deployment: null, monitoring: null, note: OPERATIONS_NOTE },
    sovereignty,
  };
}

/** Hex SHA-256 of the RFC 8785 form of the package without `signature` (ADR-0023 D6). */
export function sandboxModelPackageJcsSha256(pkg: Record<string, unknown>): string {
  return createHash('sha256').update(canonicalPackageBytes(pkg)).digest('hex');
}

/** The `signature` member of a package (ADR-0023 D6). */
export interface SandboxModelPackageSignature {
  alg: 'ES256';
  kid: string;
  jws: string;
  jcs_sha256: string;
}

/**
 * The package with its `signature` member (ADR-0023 D6): `{ alg, kid, jws,
 * jcs_sha256 }`, where `jws` is a compact ES256 JWS whose payload is the
 * RFC 8785 form of the package without `signature`, and `jcs_sha256` that
 * form's hex SHA-256. `sign` makes the JWS (the platform key, #586).
 */
export async function signSandboxModelPackage(
  pkg: Record<string, unknown>,
  sign: (payload: Uint8Array) => Promise<{ kid: string; jws: string }>,
): Promise<Record<string, unknown> & { signature: SandboxModelPackageSignature }> {
  const { signature: _signature, ...unsigned } = pkg;
  const canonical = canonicalPackageBytes(unsigned);
  const { kid, jws } = await sign(canonical);
  return {
    ...unsigned,
    signature: {
      alg: 'ES256',
      kid,
      jws,
      jcs_sha256: createHash('sha256').update(canonical).digest('hex'),
    },
  };
}

function canonicalPackageBytes(pkg: Record<string, unknown>): Uint8Array {
  const { signature: _signature, ...unsigned } = pkg;
  return new TextEncoder().encode(canonicalize(unsigned));
}

/** The `@id` the Croissant catalogue index gives a dataset of this catalogue. */
function catalogueDatasetId(origin: string, slug: string): string {
  return `${origin}/v2/catalog/datasets/${slug}`;
}

function ioSchemaRef(io: ModelCardIoSchema | null, slug: string, origin: string): string | null {
  if (io === null) return null;
  switch (io.kind) {
    case 'task':
      return `${origin}/evaluation/${io.taskSlug}`;
    case 'url':
      return io.url;
    case 'json-schema':
      // Served inline on the card, under `ioSchema`.
      return `${origin}/v2/prediction/model-cards/${slug}`;
  }
}

/** Each task and dataset version a listed result was measured on, once. */
function evaluationDatasets(
  results: ReadonlyArray<ModelCardPackageResult>,
): Array<{ phase: string; datasetSplit: string; testAnnotationSha256: string | null }> {
  const seen = new Set<string>();
  const out: Array<{ phase: string; datasetSplit: string; testAnnotationSha256: string | null }> =
    [];
  for (const r of results) {
    const split = datasetSplit(r);
    const key = `${r.taskSlug} ${split}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ phase: r.taskName, datasetSplit: split, testAnnotationSha256: null });
  }
  return out;
}

function datasetSplit(r: ModelCardPackageResult): string {
  return r.datasetVersion ? `${r.datasetSlug}@${r.datasetVersion}` : r.datasetSlug;
}

/**
 * How the scores were produced: `oci-sealed` when every listed result came
 * from a sealed container run, `oci-predictions` when every one was a
 * predictions file scored by the platform, `oci` for a mix or none.
 */
function assuranceRoute(results: ReadonlyArray<ModelCardPackageResult>): string {
  if (results.length > 0 && results.every((r) => r.mode === 'CONTAINER')) return 'oci-sealed';
  if (results.length > 0 && results.every((r) => r.mode === 'PREDICTIONS')) {
    return 'oci-predictions';
  }
  return 'oci';
}

function assuranceResult(
  r: ModelCardPackageResult,
): SandboxAssuranceResult & Record<string, unknown> {
  return {
    phase: r.taskName,
    datasetSplit: datasetSplit(r),
    phaseSplitId: r.taskSlug,
    labels: r.metrics.map(([name]) => name),
    values: Object.fromEntries(r.metrics),
    rank: null,
    scoredAt: r.scoredAt,
    evaluationScriptSha256: null,
    testAnnotationSha256: null,
    submissionId: r.submissionId,
    evaluationRoute: r.routeSlug ? { slug: r.routeSlug, version: r.routeVersion } : null,
    mode: r.mode,
    imageDigest: r.imageDigest,
  };
}

/**
 * Sovereignty (ADR-0023 D4): the jurisdictions the card declares, and
 * transfer limits derived from what each declared training dataset of the
 * catalogue says about cross-border sharing, in the manifest version the
 * card pins (the one `trainingDatasets` names).
 */
function deriveSovereignty(
  card: ModelCardWithRefs,
  datasets: ReadonlyMap<string, DatasetReferenceFacts>,
  origin: string,
): Record<string, unknown> & { jurisdictions: string[]; transferLimits: string | null } {
  const limits: string[] = [];
  const derivedFrom: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  for (const ref of card.datasetRefs) {
    if (ref.role !== 'TRAINING' || ref.datasetSlug === null || seen.has(ref.datasetSlug)) continue;
    seen.add(ref.datasetSlug);
    const facts = datasets.get(ref.datasetSlug);
    if (!facts || facts.crossBorderSharingPermitted === null) continue;
    const eligible = [...new Set(facts.jurisdictionsEligible)].sort();
    derivedFrom.push({
      '@id': catalogueDatasetId(origin, ref.datasetSlug),
      // The manifest version the terms were read from: the one the card pins.
      version: facts.sharingTermsVersion,
      crossBorderSharingPermitted: facts.crossBorderSharingPermitted,
      jurisdictionsEligible: eligible,
    });
    if (!facts.crossBorderSharingPermitted) {
      limits.push(`${facts.name}: may not be shared outside its source jurisdiction.`);
    } else if (eligible.length > 0) {
      limits.push(`${facts.name}: may be shared with ${eligible.join(', ')} only.`);
    } else {
      limits.push(`${facts.name}: may be shared with any jurisdiction.`);
    }
  }
  return {
    jurisdictions: [...new Set(card.trainingDataJurisdictions)].sort(),
    transferLimits: limits.length > 0 ? limits.join(' ') : null,
    ...(derivedFrom.length > 0 ? { derivedFrom } : {}),
  };
}
