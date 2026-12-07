import { createHash } from 'node:crypto';
import { canonicalize } from '@oci/audit';
import { compactVerify, errors, importJWK, type JWK } from 'jose';

/**
 * Verifies a signed artefact in the AI for Good Sandbox profiles (ADR-0023 D6,
 * #630): a model package or a frozen results snapshot, from OCI or the AI for
 * Good challenge platform.
 *
 * The artefact carries `signature: { alg, kid, jws, jcs_sha256 }`. `jws` is a
 * compact ES256 JWS whose payload is the RFC 8785 (JCS) canonical form of the
 * artefact **without** its `signature` member, and `jcs_sha256` is the hex
 * SHA-256 of the same bytes.
 *
 * Unlike the challenge platform's Python verifier, this one never tries every
 * key: the key is chosen by `kid`, and no matching key is a failure.
 *
 * `jwks` must be the **issuer's** JWKS, fetched from the issuer's origin by the
 * caller; never a URL the artefact names.
 */

export interface SignedArtefactJwks {
  keys: readonly JWK[];
}

export interface SignedArtefactVerification {
  /** The signature is good and covers this exact document. */
  valid: boolean;
  /**
   * The artefact **itself** says it has been withdrawn (`status: "withdrawn"`).
   * Reported whatever the signature: a withdrawn artefact with a valid
   * signature is valid **and** revoked.
   *
   * This verifier is offline, so `false` does **not** mean the artefact is
   * still published. A signed copy cannot revoke itself: the challenge
   * platform doesn't re-sign on withdraw, and an old copy saying `published`
   * stays valid forever. Whether an artefact has been withdrawn is a question
   * for its issuer (on the challenge platform, HTTP 410 and
   * `X-Package-Status: withdrawn` on `package.json`). That check belongs to
   * the caller, e.g. the verify page (#631); ADR-0023 D6 is being amended to
   * say so.
   */
  revoked: boolean;
  /** `signature.kid` as the artefact states it; null when absent. */
  kid: string | null;
  /** SHA-256 of the canonical bytes, computed here (not the claimed value); null when they can't be computed. */
  jcsSha256: string | null;
  /** Why it isn't valid, in plain words; empty when valid. */
  reasons: string[];
}

const SIGNATURE_ALG = 'ES256';

export async function verifySignedArtefact(
  document: unknown,
  jwks: SignedArtefactJwks,
): Promise<SignedArtefactVerification> {
  const reasons: string[] = [];
  const result = (kid: string | null, jcsSha256: string | null, revoked: boolean) => ({
    valid: reasons.length === 0,
    revoked,
    kid,
    jcsSha256,
    reasons,
  });

  if (!isPlainObject(document)) {
    reasons.push('The document is not a JSON object.');
    return result(null, null, false);
  }

  const revoked =
    typeof document.status === 'string' && document.status.toLowerCase() === 'withdrawn';
  const { signature, ...unsigned } = document;

  let canonical: Uint8Array;
  let jcsSha256: string;
  try {
    canonical = new TextEncoder().encode(canonicalize(unsigned));
    jcsSha256 = createHash('sha256').update(canonical).digest('hex');
  } catch (err) {
    reasons.push(`The document has no canonical form: ${(err as Error).message}`);
    return result(null, null, revoked);
  }

  if (signature === undefined) {
    reasons.push('The document has no signature member.');
    return result(null, jcsSha256, revoked);
  }
  if (!isPlainObject(signature)) {
    reasons.push('The signature member is not an object.');
    return result(null, jcsSha256, revoked);
  }

  const kid = typeof signature.kid === 'string' && signature.kid !== '' ? signature.kid : null;
  if (signature.alg !== SIGNATURE_ALG) {
    reasons.push(
      `The signature algorithm is ${JSON.stringify(signature.alg)}; only ES256 is accepted.`,
    );
  }
  if (kid === null) reasons.push('The signature has no kid.');
  if (typeof signature.jws !== 'string') reasons.push('The signature has no jws.');
  if (typeof signature.jcs_sha256 !== 'string') {
    reasons.push('The signature has no jcs_sha256.');
  } else if (signature.jcs_sha256.toLowerCase() !== jcsSha256) {
    reasons.push('jcs_sha256 does not match the SHA-256 of the document without its signature.');
  }
  if (kid === null || typeof signature.jws !== 'string') return result(kid, jcsSha256, revoked);

  const candidates = Array.isArray(jwks?.keys) ? jwks.keys.filter((k) => k.kid === kid) : [];
  if (candidates.length === 0) {
    reasons.push(`No key in the issuer's JWKS has kid ${JSON.stringify(kid)}.`);
    return result(kid, jcsSha256, revoked);
  }
  if (candidates.length > 1) {
    reasons.push(`The issuer's JWKS has more than one key with kid ${JSON.stringify(kid)}.`);
    return result(kid, jcsSha256, revoked);
  }
  const jwk = candidates[0]!;
  if (
    jwk.kty !== 'EC' ||
    jwk.crv !== 'P-256' ||
    (jwk.alg !== undefined && jwk.alg !== SIGNATURE_ALG)
  ) {
    reasons.push(`The key ${JSON.stringify(kid)} is not an ES256 (P-256) key.`);
    return result(kid, jcsSha256, revoked);
  }
  if (jwk.use !== undefined && jwk.use !== 'sig') {
    reasons.push(`The key ${JSON.stringify(kid)} is not a signing key.`);
    return result(kid, jcsSha256, revoked);
  }

  try {
    const key = await importJWK(publicPart(jwk), SIGNATURE_ALG);
    const { payload, protectedHeader } = await compactVerify(signature.jws, key, {
      algorithms: [SIGNATURE_ALG],
    });
    if (protectedHeader.kid !== undefined && protectedHeader.kid !== kid) {
      reasons.push('The JWS header names a different kid from the signature member.');
    }
    if (!sameBytes(payload, canonical)) {
      reasons.push(
        'The JWS payload is not the canonical form of this document: the document was changed after signing.',
      );
    }
  } catch (err) {
    reasons.push(jwsFailure(err));
  }

  return result(kid, jcsSha256, revoked);
}

function jwsFailure(err: unknown): string {
  if (err instanceof errors.JOSEAlgNotAllowed) {
    return 'The JWS header uses an algorithm other than ES256.';
  }
  if (err instanceof errors.JWSSignatureVerificationFailed) {
    return 'The JWS signature does not verify against the issuer key.';
  }
  if (err instanceof errors.JOSEError) return `The JWS is not valid: ${err.message}`;
  return `The JWS could not be checked: ${(err as Error).message}`;
}

/** Never import private members, even if an issuer publishes them by mistake. */
function publicPart(jwk: JWK): JWK {
  const { kty, crv, x, y } = jwk;
  return { kty, crv, x, y };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return Buffer.from(a).equals(b);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
