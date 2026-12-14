import { readFileSync } from 'node:fs';
import type { SignedArtefactJwks } from '@oci/auth';

/** The challenge platform's public origin: a trusted issuer unless the deployment says otherwise. */
export const CHALLENGE_PLATFORM_ORIGIN = 'https://competition.aiforgood.itu.int';

/**
 * Who `POST /v2/verify` trusts as an issuer of signed artefacts (#631).
 *
 * - `trustedOrigins`: `TRUSTED_ARTEFACT_ISSUERS`, comma-separated origins. When
 *   unset: this platform's own origin (`OCI_API_URL`) and the challenge
 *   platform. The endpoint fetches nothing outside this list.
 * - `pinnedJwks`: `ARTEFACT_ISSUER_JWKS_FILE`, optional. A JSON file mapping an
 *   origin to its JWKS (`{ "<origin>": { "keys": [...] } }`). For a deployment
 *   that can't reach the issuer, and for the end-to-end tests. A pinned key
 *   set is never refreshed, so a rotated key needs a new file. Each origin in
 *   it must also be trusted.
 *
 * Read once at start; a malformed value stops the start instead of widening or
 * silently narrowing the list.
 */
export interface VerifyConfig {
  trustedOrigins: ReadonlySet<string>;
  pinnedJwks: ReadonlyMap<string, SignedArtefactJwks>;
}

export const VERIFY_CONFIG = Symbol('VERIFY_CONFIG');

export function loadVerifyConfig(env: NodeJS.ProcessEnv = process.env): VerifyConfig {
  const ownOrigin = (env.OCI_API_URL || `http://localhost:${env.PORT ?? 3000}`).trim();
  const listed = env.TRUSTED_ARTEFACT_ISSUERS?.trim()
    ? env.TRUSTED_ARTEFACT_ISSUERS.split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [ownOrigin, CHALLENGE_PLATFORM_ORIGIN];
  const trustedOrigins = new Set(
    listed.map((entry) => toOrigin(entry, 'TRUSTED_ARTEFACT_ISSUERS')),
  );

  const pinnedJwks = new Map<string, SignedArtefactJwks>();
  const file = env.ARTEFACT_ISSUER_JWKS_FILE?.trim();
  if (file) {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- the operator's own setting, read once at start; never a request value
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));
    if (!isPlainObject(parsed)) {
      throw new Error('ARTEFACT_ISSUER_JWKS_FILE must hold a JSON object of origin → JWKS.');
    }
    for (const [entry, jwks] of Object.entries(parsed)) {
      const origin = toOrigin(entry, 'ARTEFACT_ISSUER_JWKS_FILE');
      if (!trustedOrigins.has(origin)) {
        throw new Error(
          `ARTEFACT_ISSUER_JWKS_FILE pins ${origin}, which is not in TRUSTED_ARTEFACT_ISSUERS.`,
        );
      }
      if (!isPlainObject(jwks) || !Array.isArray(jwks.keys)) {
        throw new Error(`ARTEFACT_ISSUER_JWKS_FILE: the entry for ${origin} has no keys array.`);
      }
      pinnedJwks.set(origin, { keys: jwks.keys as SignedArtefactJwks['keys'] });
    }
  }
  return { trustedOrigins, pinnedJwks };
}

/**
 * An allowlist entry must be a bare origin. `https:` always; `http:` only for
 * a loopback host, so a local stack can trust itself.
 */
function toOrigin(entry: string, setting: string): string {
  let url: URL;
  try {
    url = new URL(entry);
  } catch {
    throw new Error(`${setting}: ${JSON.stringify(entry)} is not a URL.`);
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error(`${setting}: ${entry} must be https (http only for localhost).`);
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error(`${setting}: ${entry} must be an origin, without a path, query or user.`);
  }
  return url.origin;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
