import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { canonicalize } from '@oci/audit';
import { SANDBOX_MODEL_PACKAGE_SECTIONS } from '@oci/shared-types';
import { CompactSign, exportJWK, generateKeyPair, type JWK } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import { verifySignedArtefact, type SignedArtefactJwks } from './signed-artefact.js';

// The example package lives with the schema in @oci/shared-types (#630).
const fixturesDir = join(
  dirname(createRequire(import.meta.url).resolve('@oci/shared-types/package.json')),
  'fixtures',
  'sandbox-model-package',
);
const unsigned = JSON.parse(
  readFileSync(join(fixturesDir, 'example-unsigned.json'), 'utf8'),
) as Record<string, unknown>;

const SECTIONS = SANDBOX_MODEL_PACKAGE_SECTIONS;

const KID = 'throwaway-test-key';
let jwks: SignedArtefactJwks;
let privateKey: CryptoKey;

const b64url = (s: string | Uint8Array) => Buffer.from(s).toString('base64url');
const jcsOf = (doc: Record<string, unknown>) => canonicalize(doc);
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

async function sign(doc: Record<string, unknown>, kid = KID): Promise<Record<string, unknown>> {
  const jcs = jcsOf(doc);
  const jws = await new CompactSign(new TextEncoder().encode(jcs))
    .setProtectedHeader({ alg: 'ES256', kid, typ: 'JOSE' })
    .sign(privateKey);
  return { ...doc, signature: { alg: 'ES256', kid, jws, jcs_sha256: sha256(jcs) } };
}

const clone = <T>(v: T): T => structuredClone(v);
const sig = (doc: Record<string, unknown>) => doc.signature as Record<string, string>;

beforeAll(async () => {
  const pair = await generateKeyPair('ES256', { extractable: true });
  privateKey = pair.privateKey;
  const pub: JWK = await exportJWK(pair.publicKey);
  jwks = { keys: [{ ...pub, kid: KID, use: 'sig', alg: 'ES256' }] };
});

describe('verifySignedArtefact (#630)', () => {
  it('verifies a package signed with the issuer key', async () => {
    const signed = await sign(unsigned);
    const r = await verifySignedArtefact(signed, jwks);
    expect(r).toEqual({
      valid: true,
      revoked: false,
      kid: KID,
      jcsSha256: sha256(jcsOf(unsigned)),
      reasons: [],
    });
  });

  it('does not depend on key order (RFC 8785)', async () => {
    const signed = await sign(unsigned);
    const reordered = Object.fromEntries(Object.entries(signed).reverse());
    expect((await verifySignedArtefact(reordered, jwks)).valid).toBe(true);
  });

  it.each(SECTIONS)('fails when one byte in %s changes', async (section) => {
    const signed = await sign(unsigned);
    // Change one character inside the first string value of the section.
    const text = JSON.stringify(new Map(Object.entries(signed)).get(section));
    const at = text.indexOf('":"') + 3;
    const ch = text.charAt(at) === 'x' ? 'y' : 'x';
    const changed: unknown = JSON.parse(text.slice(0, at) + ch + text.slice(at + 1));
    const tampered = Object.fromEntries(
      Object.entries(signed).map(([k, v]) => [k, k === section ? changed : v]),
    );
    const r = await verifySignedArtefact(tampered, jwks);
    expect(r.valid).toBe(false);
    expect(r.reasons.join(' ')).toMatch(/jcs_sha256 does not match/);
    expect(r.reasons.join(' ')).toMatch(/document was changed after signing/);
  });

  it('fails when a top-level member changes, even with jcs_sha256 recomputed', async () => {
    const signed = await sign(unsigned);
    const tampered = clone(signed);
    tampered.issuedAt = '2026-11-21T09:30:00.000000+00:00';
    const { signature: _drop, ...rest } = tampered;
    sig(tampered).jcs_sha256 = sha256(jcsOf(rest));
    const r = await verifySignedArtefact(tampered, jwks);
    expect(r.valid).toBe(false);
    expect(r.reasons).toEqual([
      'The JWS payload is not the canonical form of this document: the document was changed after signing.',
    ]);
  });

  it('fails without a signature member', async () => {
    const r = await verifySignedArtefact(clone(unsigned), jwks);
    expect(r.valid).toBe(false);
    expect(r.reasons).toEqual(['The document has no signature member.']);
  });

  it('fails on an unknown kid, without trying the other keys', async () => {
    const signed = await sign(unsigned, 'another-kid');
    const r = await verifySignedArtefact(signed, jwks);
    expect(r.valid).toBe(false);
    expect(r.reasons).toEqual([`No key in the issuer's JWKS has kid "another-kid".`]);
  });

  it('fails on alg none, in the member and in the JWS header', async () => {
    const jcs = jcsOf(unsigned);
    const jws = `${b64url(JSON.stringify({ alg: 'none', kid: KID }))}.${b64url(jcs)}.`;
    const doc = {
      ...clone(unsigned),
      signature: { alg: 'none', kid: KID, jws, jcs_sha256: sha256(jcs) },
    };
    const r = await verifySignedArtefact(doc, jwks);
    expect(r.valid).toBe(false);
    expect(r.reasons[0]).toBe('The signature algorithm is "none"; only ES256 is accepted.');

    // Member claims ES256 but the header says none.
    sig(doc).alg = 'ES256';
    const r2 = await verifySignedArtefact(doc, jwks);
    expect(r2.valid).toBe(false);
    expect(r2.reasons.join(' ')).toMatch(/JWS/);
  });

  it('fails on HS256, in the member and in the JWS header', async () => {
    const jcs = jcsOf(unsigned);
    const secret = new TextEncoder().encode('a shared secret anyone could guess');
    const jws = await new CompactSign(new TextEncoder().encode(jcs))
      .setProtectedHeader({ alg: 'HS256', kid: KID })
      .sign(secret);
    const doc = {
      ...clone(unsigned),
      signature: { alg: 'HS256', kid: KID, jws, jcs_sha256: sha256(jcs) },
    };
    const r = await verifySignedArtefact(doc, jwks);
    expect(r.valid).toBe(false);
    expect(r.reasons).toContain('The signature algorithm is "HS256"; only ES256 is accepted.');

    sig(doc).alg = 'ES256';
    const r2 = await verifySignedArtefact(doc, jwks);
    expect(r2.valid).toBe(false);
    expect(r2.reasons).toEqual(['The JWS header uses an algorithm other than ES256.']);
  });

  it('fails on a jcs_sha256 mismatch alone', async () => {
    const signed = await sign(unsigned);
    sig(signed).jcs_sha256 = '0'.repeat(64);
    const r = await verifySignedArtefact(signed, jwks);
    expect(r.valid).toBe(false);
    expect(r.reasons).toEqual([
      'jcs_sha256 does not match the SHA-256 of the document without its signature.',
    ]);
  });

  it('fails when signed by another key under the same kid', async () => {
    const other = await generateKeyPair('ES256');
    const jcs = jcsOf(unsigned);
    const jws = await new CompactSign(new TextEncoder().encode(jcs))
      .setProtectedHeader({ alg: 'ES256', kid: KID })
      .sign(other.privateKey);
    const doc = {
      ...clone(unsigned),
      signature: { alg: 'ES256', kid: KID, jws, jcs_sha256: sha256(jcs) },
    };
    const r = await verifySignedArtefact(doc, jwks);
    expect(r.reasons).toEqual(['The JWS signature does not verify against the issuer key.']);
  });

  it('refuses a JWKS entry that is not a P-256 signing key', async () => {
    const signed = await sign(unsigned);
    const rsa = { keys: [{ kty: 'RSA', kid: KID, n: 'AQAB', e: 'AQAB' }] };
    expect((await verifySignedArtefact(signed, rsa)).reasons).toEqual([
      `The key "${KID}" is not an ES256 (P-256) key.`,
    ]);
    const enc = { keys: [{ ...jwks.keys[0], use: 'enc' }] };
    expect((await verifySignedArtefact(signed, enc)).reasons).toEqual([
      `The key "${KID}" is not a signing key.`,
    ]);
  });

  it('reports a withdrawn package as valid and revoked', async () => {
    const signed = await sign({ ...clone(unsigned), status: 'withdrawn' });
    const r = await verifySignedArtefact(signed, jwks);
    expect(r.valid).toBe(true);
    expect(r.revoked).toBe(true);
  });

  it('reports revoked even when the signature is bad', async () => {
    const signed = await sign({ ...clone(unsigned), status: 'withdrawn' });
    sig(signed).jcs_sha256 = '0'.repeat(64);
    const r = await verifySignedArtefact(signed, jwks);
    expect(r.valid).toBe(false);
    expect(r.revoked).toBe(true);
  });

  it('fails on something that is not a JSON object', async () => {
    for (const doc of [null, 'text', [], 42]) {
      const r = await verifySignedArtefact(doc, jwks);
      expect(r.valid).toBe(false);
      expect(r.reasons).toEqual(['The document is not a JSON object.']);
    }
  });
});

describe('verifySignedArtefact on packages the AI for Good challenge platform signed (#630)', () => {
  const read = (file: string) =>
    JSON.parse(readFileSync(join(fixturesDir, file), 'utf8')) as Record<string, unknown>;
  const forkJwks = read('fork-jwks.json') as unknown as SignedArtefactJwks;

  it.each(['fork-signed-package.json', 'fork-signed-package-minimal.json'])(
    'verifies %s with the fork JWKS',
    async (file) => {
      const doc = read(file);
      const r = await verifySignedArtefact(doc, forkJwks);
      expect(r.reasons).toEqual([]);
      expect(r.valid).toBe(true);
      expect(r.revoked).toBe(false);
      expect(r.kid).toBe(sig(doc).kid);
      expect(r.jcsSha256).toBe(sig(doc).jcs_sha256);
    },
  );

  it('fails when a score in the fork-signed package changes', async () => {
    const doc = read('fork-signed-package.json');
    const results = (doc.assurance as { results: { values: Record<string, number> }[] }).results;
    results[0]!.values.wmape = 0.01;
    expect((await verifySignedArtefact(doc, forkJwks)).valid).toBe(false);
  });
});
