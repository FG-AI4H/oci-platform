import {
  BadGatewayException,
  BadRequestException,
  Inject,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { verifySignedArtefact } from '@oci/auth';
import {
  RESULTS_SNAPSHOT_PROFILE,
  SANDBOX_MODEL_PACKAGE_PROFILE,
  VERIFY_MAX_DOCUMENT_BYTES,
  type ArtefactIssuerStatus,
  type ModelPackagePins,
  type ResultsSnapshotPins,
  type VerifiedArtefactKind,
  type VerifyArtefactRequest,
  type VerifyArtefactResult,
} from '@oci/shared-types';
import {
  ArtefactFetchError,
  FETCH_IMPL,
  fetchJsonOnOrigin,
  type FetchedJson,
  type FetchImpl,
} from './artefact-fetcher.js';
import { IssuerJwksService, IssuerKeysUnavailableError } from './issuer-jwks.service.js';
import { VERIFY_CONFIG, type VerifyConfig } from './verify.config.js';

/**
 * `POST /v2/verify` (#631): is this signed Sandbox artefact genuine, who
 * issued it, and has its issuer withdrawn it?
 *
 * 1. The document is the pasted JSON, or fetched from a `url` on a trusted
 *    issuer's origin (400 otherwise).
 * 2. The issuer is the origin of the document's `id`, if that origin is
 *    trusted. `rightsAndTrust.jwks` and the document's own `jwks` are never
 *    followed.
 * 3. The signature is checked against the issuer's key set
 *    (`verifySignedArtefact`, #630). An issuer whose keys can't be fetched is a
 *    502, not an "invalid": nothing was learnt about the document.
 * 4. The issuer is asked whether the artefact is still published, at
 *    `<id>package.json` or `<id>snapshot.json`, because a signed copy can't
 *    revoke itself. A withdrawn artefact with a good signature is valid and
 *    revoked.
 */
@Injectable()
export class VerifyService {
  constructor(
    @Inject(VERIFY_CONFIG) private readonly config: VerifyConfig,
    @Inject(IssuerJwksService) private readonly jwks: IssuerJwksService,
    @Inject(FETCH_IMPL) private readonly fetchImpl: FetchImpl,
  ) {}

  async verify(body: VerifyArtefactRequest): Promise<VerifyArtefactResult> {
    const { document, fetched } = body.url
      ? await this.fetchDocument(body.url)
      : { document: this.pastedDocument(body.document), fetched: null };

    const profile = typeof document.profile === 'string' ? document.profile : null;
    const kind = kindOf(profile);
    const issuer = this.issuerOf(document);

    if (issuer === null) {
      const offline = await verifySignedArtefact(document, { keys: [] });
      return this.result(document, kind, {
        valid: false,
        revoked: offline.revoked,
        issuer: null,
        issuerStatus: 'not-checked',
        kid: offline.kid,
        jcsSha256: offline.jcsSha256,
        reasons: [
          "The document's id is not on a trusted issuer's origin, so there is no key to check it against.",
        ],
      });
    }

    const kid = signatureKid(document);
    let keys;
    try {
      keys = await this.jwks.keysFor(issuer, kid);
    } catch (err) {
      if (err instanceof IssuerKeysUnavailableError) throw new BadGatewayException(err.message);
      throw err;
    }
    const checked = await verifySignedArtefact(document, keys);
    const reasons = [...checked.reasons];
    if (kind === null) {
      reasons.push(
        `The profile ${JSON.stringify(profile)} is not one this platform verifies (model package or results snapshot).`,
      );
    }
    const issuerStatus = kind ? await this.issuerStatus(document, kind, fetched) : 'not-checked';

    return this.result(document, kind, {
      valid: reasons.length === 0,
      revoked: checked.revoked || issuerStatus === 'withdrawn',
      issuer,
      issuerStatus,
      kid: checked.kid,
      jcsSha256: checked.jcsSha256,
      reasons,
    });
  }

  private pastedDocument(document: Record<string, unknown> | undefined): Record<string, unknown> {
    // The schema guarantees a document when there's no url.
    const doc = document ?? {};
    let serialised: string;
    try {
      serialised = JSON.stringify(doc);
    } catch {
      // A document nested deeper than the stack allows.
      throw new BadRequestException('The document is nested too deeply to check.');
    }
    if (Buffer.byteLength(serialised) > VERIFY_MAX_DOCUMENT_BYTES) {
      throw new BadRequestException('The document is larger than 1 MB.');
    }
    return doc;
  }

  private async fetchDocument(
    raw: string,
  ): Promise<{ document: Record<string, unknown>; fetched: FetchedJson }> {
    const url = new URL(raw);
    if (!this.config.trustedOrigins.has(url.origin)) {
      throw new BadRequestException(
        `${url.origin} is not a trusted issuer. This platform only fetches artefacts from: ${[
          ...this.config.trustedOrigins,
        ].join(', ')}.`,
      );
    }
    let fetched: FetchedJson;
    try {
      fetched = await fetchJsonOnOrigin(url, this.fetchImpl);
    } catch (err) {
      if (!(err instanceof ArtefactFetchError)) throw err;
      if (err.failure === 'timeout' || err.failure === 'network') {
        throw new BadGatewayException(err.message);
      }
      throw new UnprocessableEntityException(err.message);
    }
    // 410 is how the challenge platform serves a withdrawn package: still verify it.
    if (fetched.status !== 200 && fetched.status !== 410) {
      throw new UnprocessableEntityException(
        fetched.status === 404
          ? 'Nothing was found at that URL.'
          : `The issuer answered HTTP ${fetched.status} for that URL.`,
      );
    }
    if (!isPlainObject(fetched.json)) {
      throw new UnprocessableEntityException('The answer at that URL is not a JSON object.');
    }
    return { document: fetched.json, fetched };
  }

  /** The trusted origin of the document's `id`, or null. */
  private issuerOf(document: Record<string, unknown>): string | null {
    if (typeof document.id !== 'string') return null;
    let id: URL;
    try {
      id = new URL(document.id);
    } catch {
      return null;
    }
    return this.config.trustedOrigins.has(id.origin) ? id.origin : null;
  }

  /**
   * Ask the issuer, at the artefact's own JSON URL. When the caller's `url`
   * was that URL, its answer is reused rather than fetched twice.
   */
  private async issuerStatus(
    document: Record<string, unknown>,
    kind: VerifiedArtefactKind,
    fetched: FetchedJson | null,
  ): Promise<ArtefactIssuerStatus> {
    const statusUrl = statusUrlOf(document.id as string, kind);
    let answer: Pick<FetchedJson, 'status' | 'headers'>;
    if (fetched && fetched.url.href === statusUrl.href) {
      answer = fetched;
    } else {
      try {
        answer = await fetchJsonOnOrigin(statusUrl, this.fetchImpl);
      } catch {
        return 'unreachable';
      }
    }
    if (answer.status === 410) return 'withdrawn';
    if (answer.headers.get('x-package-status')?.toLowerCase() === 'withdrawn') return 'withdrawn';
    if (answer.status === 200) return 'published';
    if (answer.status === 404) return 'not-found';
    return 'unreachable';
  }

  private result(
    document: Record<string, unknown>,
    kind: VerifiedArtefactKind | null,
    common: Pick<
      VerifyArtefactResult,
      'valid' | 'revoked' | 'issuer' | 'issuerStatus' | 'kid' | 'jcsSha256' | 'reasons'
    >,
  ): VerifyArtefactResult {
    const profile = typeof document.profile === 'string' ? document.profile : null;
    const base = { ...common, profile };
    if (kind === 'model-package') {
      return {
        ...base,
        kind,
        issuedAt: stringOrNull(document.issuedAt),
        pins: modelPackagePins(document),
      };
    }
    if (kind === 'results-snapshot') {
      return {
        ...base,
        kind,
        issuedAt: stringOrNull(document.takenAt),
        pins: resultsSnapshotPins(document),
      };
    }
    return { ...base, kind: null, issuedAt: stringOrNull(document.issuedAt), pins: null };
  }
}

function kindOf(profile: string | null): VerifiedArtefactKind | null {
  if (profile === SANDBOX_MODEL_PACKAGE_PROFILE) return 'model-package';
  if (profile === RESULTS_SNAPSHOT_PROFILE) return 'results-snapshot';
  return null;
}

/** `<id>package.json` / `<id>snapshot.json`, on the id's origin (the id ends in `/` on the challenge platform). */
function statusUrlOf(id: string, kind: VerifiedArtefactKind): URL {
  const base = new URL(id);
  base.search = '';
  base.hash = '';
  if (!base.pathname.endsWith('/')) base.pathname += '/';
  return new URL(kind === 'model-package' ? 'package.json' : 'snapshot.json', base);
}

function signatureKid(document: Record<string, unknown>): string | null {
  const signature = document.signature;
  if (!isPlainObject(signature)) return null;
  return typeof signature.kid === 'string' && signature.kid !== '' ? signature.kid : null;
}

function modelPackagePins(document: Record<string, unknown>): ModelPackagePins {
  const runtime = isPlainObject(document.runtime) ? document.runtime : {};
  const lineage = isPlainObject(document.dataAndLineage) ? document.dataAndLineage : {};
  const training = Array.isArray(lineage.trainingDatasets) ? lineage.trainingDatasets : [];
  return {
    imageDigest: stringOrNull(runtime.imageDigest),
    datasets: training
      .filter(isPlainObject)
      .flatMap((ref) =>
        typeof ref['@id'] === 'string'
          ? [{ '@id': ref['@id'], manifestSha256: stringOrNull(ref.manifestSha256) }]
          : [],
      ),
  };
}

function resultsSnapshotPins(document: Record<string, unknown>): ResultsSnapshotPins {
  return {
    evaluationScriptSha256: stringOrNull(document.evaluationScriptSha256),
    testAnnotationSha256: stringOrNull(document.testAnnotationSha256),
  };
}

function stringOrNull(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
