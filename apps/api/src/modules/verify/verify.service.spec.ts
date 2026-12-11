import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import {
  BadGatewayException,
  BadRequestException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { canonicalize } from '@oci/audit';
import { RESULTS_SNAPSHOT_PROFILE, type VerifyArtefactResult } from '@oci/shared-types';
import { CompactSign, exportJWK, generateKeyPair } from 'jose';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FetchImpl } from './artefact-fetcher.js';
import { IssuerJwksService } from './issuer-jwks.service.js';
import type { VerifyConfig } from './verify.config.js';
import { VerifyService } from './verify.service.js';

/**
 * #631 — the verify flow against a stand-in issuer. The model packages are the
 * ones the challenge platform signed (fixtures from #630, issuer
 * https://api.example.org); the results snapshot is signed here with a
 * throwaway key in the snapshot profile the platform uses.
 */

const fixtures = join(
  dirname(createRequire(import.meta.url).resolve('@oci/shared-types/package.json')),
  'fixtures',
  'sandbox-model-package',
);
const read = (name: string) => JSON.parse(readFileSync(join(fixtures, name), 'utf8'));
const forkPackage = read('fork-signed-package.json') as Record<string, unknown>;
const forkJwks = read('fork-jwks.json');

const ISSUER = 'https://api.example.org';
const PACKAGE_JSON = `${forkPackage.id as string}package.json`;
const SNAPSHOT_ISSUER = 'https://snapshots.example';

type Route = () => Response;
let routes: Map<string, Route>;
let requested: string[];

const json =
  (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', ...headers },
    });

const fakeFetch: FetchImpl = async (input) => {
  const href = input instanceof URL ? input.href : String(input);
  requested.push(href);
  const route = routes.get(href);
  if (!route) throw new TypeError('fetch failed');
  return route();
};

let snapshotKey: CryptoKey;
let snapshotJwks: { keys: Record<string, unknown>[] };

async function signedSnapshot(
  overrides: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const doc = {
    profile: RESULTS_SNAPSHOT_PROFILE,
    id: `${SNAPSHOT_ISSUER}/api/public/results/7/`,
    status: 'published',
    label: 'Final',
    takenAt: '2026-12-01T10:00:00+00:00',
    evaluationScriptSha256: 'a'.repeat(64),
    testAnnotationSha256: 'b'.repeat(64),
    rows: [{ rank: 1, values: [0.91] }],
    ...overrides,
  };
  const jcs = canonicalize(doc);
  const jws = await new CompactSign(new TextEncoder().encode(jcs))
    .setProtectedHeader({ alg: 'ES256', kid: 'snap', typ: 'JOSE' })
    .sign(snapshotKey);
  const sha = createHash('sha256').update(jcs).digest('hex');
  return { ...doc, signature: { alg: 'ES256', kid: 'snap', jws, jcs_sha256: sha } };
}

function service(trusted: string[] = [ISSUER, SNAPSHOT_ISSUER]): VerifyService {
  const config: VerifyConfig = { trustedOrigins: new Set(trusted), pinnedJwks: new Map() };
  const jwks = new IssuerJwksService(config, fakeFetch, () => Date.now());
  return new VerifyService(config, jwks, fakeFetch);
}

beforeAll(async () => {
  const pair = await generateKeyPair('ES256', { extractable: true });
  snapshotKey = pair.privateKey;
  const pub = await exportJWK(pair.publicKey);
  snapshotJwks = { keys: [{ ...pub, kid: 'snap', use: 'sig', alg: 'ES256' }] };
});

beforeEach(() => {
  requested = [];
  routes = new Map([
    [`${ISSUER}/.well-known/jwks.json`, json(forkJwks)],
    [PACKAGE_JSON, json(forkPackage, 200, { 'x-package-status': 'published' })],
    [`${SNAPSHOT_ISSUER}/.well-known/jwks.json`, json(snapshotJwks)],
  ]);
});

describe('VerifyService (#631)', () => {
  it('verifies the challenge platform package: valid, published, with its pins', async () => {
    const r = await service().verify({ document: structuredClone(forkPackage) });
    expect(r).toMatchObject<Partial<VerifyArtefactResult>>({
      valid: true,
      revoked: false,
      issuer: ISSUER,
      issuerStatus: 'published',
      kind: 'model-package',
      profile: 'aiforgood-sandbox-model-package/0.1',
      issuedAt: forkPackage.issuedAt as string,
      reasons: [],
    });
    expect(r.kid).toBe(forkJwks.keys[0].kid);
    expect(r.jcsSha256).toBe((forkPackage.signature as { jcs_sha256: string }).jcs_sha256);
    expect(r.pins).toEqual({
      imageDigest: null,
      datasets: [
        {
          '@id': 'https://api.example.org/api/public/challenges/1/datasets/1/croissant.jsonld',
          manifestSha256: 'b62934a9db0236447ec16b804d23571f8079f93abb1583bab9c7cd5d16e67a69',
        },
      ],
    });
  });

  it('a tampered package is invalid, with a reason', async () => {
    const tampered = structuredClone(forkPackage);
    (tampered.rightsAndTrust as Record<string, unknown>).licence = 'CC0-1.0';
    const r = await service().verify({ document: tampered });
    expect(r.valid).toBe(false);
    expect(r.reasons.join(' ')).toMatch(/jcs_sha256 does not match|changed after signing/);
  });

  it('a withdrawn package (410 from the issuer) is valid and revoked', async () => {
    routes.set(PACKAGE_JSON, json(forkPackage, 410, { 'x-package-status': 'withdrawn' }));
    const r = await service().verify({ document: structuredClone(forkPackage) });
    expect(r).toMatchObject({ valid: true, revoked: true, issuerStatus: 'withdrawn' });
  });

  it('fetches by url, and reuses that answer as the withdrawal check', async () => {
    routes.set(PACKAGE_JSON, json(forkPackage, 410, { 'x-package-status': 'withdrawn' }));
    const r = await service().verify({ url: PACKAGE_JSON });
    expect(r).toMatchObject({ valid: true, revoked: true, issuerStatus: 'withdrawn' });
    expect(requested.filter((u) => u === PACKAGE_JSON)).toHaveLength(1);
  });

  it('valid when the issuer cannot be asked about withdrawal, and says so', async () => {
    routes.delete(PACKAGE_JSON);
    const r = await service().verify({ document: structuredClone(forkPackage) });
    expect(r).toMatchObject({ valid: true, revoked: false, issuerStatus: 'unreachable' });
  });

  it('verifies a results snapshot, with its own pins', async () => {
    const snapshot = await signedSnapshot();
    routes.set(`${SNAPSHOT_ISSUER}/api/public/results/7/snapshot.json`, json(snapshot));
    const r = await service().verify({ document: snapshot });
    expect(r).toMatchObject({
      valid: true,
      revoked: false,
      kind: 'results-snapshot',
      issuer: SNAPSHOT_ISSUER,
      issuerStatus: 'published',
      issuedAt: '2026-12-01T10:00:00+00:00',
      pins: { evaluationScriptSha256: 'a'.repeat(64), testAnnotationSha256: 'b'.repeat(64) },
    });
  });

  it('a snapshot the issuer no longer serves is not-found, not revoked', async () => {
    const r = await service().verify({ document: await signedSnapshot() });
    expect(r).toMatchObject({ valid: true, revoked: false, issuerStatus: 'unreachable' });
    routes.set(`${SNAPSHOT_ISSUER}/api/public/results/7/snapshot.json`, json({}, 404));
    const r404 = await service().verify({ document: await signedSnapshot() });
    expect(r404).toMatchObject({ valid: true, revoked: false, issuerStatus: 'not-found' });
  });

  describe('trusted-issuer allowlist', () => {
    it('refuses a url on another origin, without fetching it', async () => {
      await expect(
        service().verify({ url: 'https://evil.example/package.json' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(requested).toEqual([]);
    });

    it('refuses a redirect off the trusted origin, without following it', async () => {
      routes.set(
        PACKAGE_JSON,
        () =>
          new Response(null, { status: 302, headers: { location: 'https://evil.example/p.json' } }),
      );
      await expect(service().verify({ url: PACKAGE_JSON })).rejects.toBeInstanceOf(
        UnprocessableEntityException,
      );
      expect(requested).not.toContain('https://evil.example/p.json');
    });

    it('a document whose id is not on a trusted origin is invalid and fetches nothing', async () => {
      const r = await service([SNAPSHOT_ISSUER]).verify({ document: structuredClone(forkPackage) });
      expect(r).toMatchObject({ valid: false, issuer: null, issuerStatus: 'not-checked' });
      expect(r.reasons[0]).toMatch(/not on a trusted issuer/);
      expect(requested).toEqual([]);
    });

    it('never takes the key set from a URL the document names', async () => {
      const doc = structuredClone(forkPackage);
      (doc.rightsAndTrust as Record<string, unknown>).jwks = 'https://evil.example/jwks.json';
      await service().verify({ document: doc });
      expect(requested).not.toContain('https://evil.example/jwks.json');
      expect(requested).toContain(`${ISSUER}/.well-known/jwks.json`);
    });
  });

  it('a pasted document too deep to serialise is a 400, not a crash', async () => {
    let deep: Record<string, unknown> = {};
    for (let i = 0; i < 200_000; i++) deep = { d: deep };
    await expect(service().verify({ document: deep })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('an issuer whose keys cannot be fetched is a 502, not an invalid verdict', async () => {
    routes.delete(`${ISSUER}/.well-known/jwks.json`);
    await expect(
      service().verify({ document: structuredClone(forkPackage) }),
    ).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('a document in another profile is invalid even with a good signature', async () => {
    const other = await signedSnapshot({ profile: 'something-else/1' });
    const r = await service().verify({ document: other });
    expect(r.valid).toBe(false);
    expect(r.reasons).toEqual([expect.stringMatching(/not one this platform verifies/)]);
    expect(r.kind).toBeNull();
    expect(r.issuerStatus).toBe('not-checked');
  });
});
