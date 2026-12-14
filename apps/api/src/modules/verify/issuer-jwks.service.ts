import { Inject, Injectable } from '@nestjs/common';
import type { SignedArtefactJwks } from '@oci/auth';
import {
  ArtefactFetchError,
  FETCH_IMPL,
  fetchJsonOnOrigin,
  type FetchImpl,
} from './artefact-fetcher.js';
import { VERIFY_CONFIG, type VerifyConfig } from './verify.config.js';

export const JWKS_TTL_MS = 10 * 60_000;
/** An unknown kid refetches at most this often per issuer, so unknown kids can't drive traffic to it. */
export const JWKS_REFETCH_MIN_INTERVAL_MS = 30_000;
export const NOW = Symbol('VERIFY_NOW');

export class IssuerKeysUnavailableError extends Error {
  constructor(
    readonly issuer: string,
    reason: string,
  ) {
    super(`The keys of ${issuer} could not be fetched: ${reason}`);
    this.name = 'IssuerKeysUnavailableError';
  }
}

interface CachedJwks {
  jwks: SignedArtefactJwks;
  fetchedAt: number;
}

/**
 * The trusted issuers' key sets (#631), from `<issuer origin>/.well-known/jwks.json`
 * and never from a URL a document names. Cached for 10 minutes; a kid the
 * cached set doesn't have triggers one refetch (key rotation), rate-limited
 * per issuer. Pinned key sets (`ARTEFACT_ISSUER_JWKS_FILE`) are used as they
 * are.
 */
@Injectable()
export class IssuerJwksService {
  private readonly cache = new Map<string, CachedJwks>();
  private readonly inFlight = new Map<string, Promise<SignedArtefactJwks>>();

  constructor(
    @Inject(VERIFY_CONFIG) private readonly config: VerifyConfig,
    @Inject(FETCH_IMPL) private readonly fetchImpl: FetchImpl,
    @Inject(NOW) private readonly now: () => number,
  ) {}

  /** `issuer` must already be a trusted origin. */
  async keysFor(issuer: string, kid: string | null): Promise<SignedArtefactJwks> {
    const pinned = this.config.pinnedJwks.get(issuer);
    if (pinned) return pinned;
    if (!this.config.trustedOrigins.has(issuer)) {
      throw new IssuerKeysUnavailableError(issuer, 'it is not a trusted issuer');
    }

    const cached = this.cache.get(issuer);
    const age = cached ? this.now() - cached.fetchedAt : Infinity;
    if (cached && age < JWKS_TTL_MS) {
      const knowsKid = kid === null || cached.jwks.keys.some((k) => k.kid === kid);
      if (knowsKid || age < JWKS_REFETCH_MIN_INTERVAL_MS) return cached.jwks;
    }
    return this.fetch(issuer);
  }

  private fetch(issuer: string): Promise<SignedArtefactJwks> {
    const pending = this.inFlight.get(issuer);
    if (pending) return pending;
    const request = this.download(issuer).finally(() => this.inFlight.delete(issuer));
    this.inFlight.set(issuer, request);
    return request;
  }

  private async download(issuer: string): Promise<SignedArtefactJwks> {
    let fetched;
    try {
      fetched = await fetchJsonOnOrigin(new URL('/.well-known/jwks.json', issuer), this.fetchImpl);
    } catch (err) {
      throw new IssuerKeysUnavailableError(
        issuer,
        err instanceof ArtefactFetchError ? err.message : 'the request failed',
      );
    }
    const { status, json } = fetched;
    if (status !== 200) {
      throw new IssuerKeysUnavailableError(issuer, `it answered HTTP ${status}`);
    }
    if (!isJwks(json)) {
      throw new IssuerKeysUnavailableError(issuer, 'the answer is not a JWK Set');
    }
    const jwks: SignedArtefactJwks = { keys: json.keys };
    this.cache.set(issuer, { jwks, fetchedAt: this.now() });
    return jwks;
  }
}

function isJwks(v: unknown): v is SignedArtefactJwks {
  return (
    typeof v === 'object' &&
    v !== null &&
    Array.isArray((v as { keys?: unknown }).keys) &&
    (v as { keys: unknown[] }).keys.every((k) => typeof k === 'object' && k !== null)
  );
}
