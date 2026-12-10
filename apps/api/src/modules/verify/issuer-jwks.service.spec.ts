import { describe, expect, it } from 'vitest';
import type { FetchImpl } from './artefact-fetcher.js';
import {
  IssuerJwksService,
  IssuerKeysUnavailableError,
  JWKS_REFETCH_MIN_INTERVAL_MS,
  JWKS_TTL_MS,
} from './issuer-jwks.service.js';
import type { VerifyConfig } from './verify.config.js';

/** #631 — issuer key sets: from the issuer's origin only, cached 10 minutes, one refetch on an unknown kid. */

const ISSUER = 'https://issuer.example';
const key = (kid: string) => ({ kty: 'EC', crv: 'P-256', x: 'x', y: 'y', kid });

function setup(pinned: Record<string, { keys: ReturnType<typeof key>[] }> = {}) {
  let clock = 1_000_000;
  let served = { keys: [key('k1')] };
  const requested: string[] = [];
  const fetchImpl: FetchImpl = async (input) => {
    requested.push(String(input));
    return Response.json(served);
  };
  const config: VerifyConfig = {
    trustedOrigins: new Set([ISSUER]),
    pinnedJwks: new Map(Object.entries(pinned)),
  };
  const service = new IssuerJwksService(config, fetchImpl, () => clock);
  return {
    service,
    requested,
    advance: (ms: number) => (clock += ms),
    serve: (keys: string[]) => (served = { keys: keys.map(key) }),
  };
}

describe('IssuerJwksService (#631)', () => {
  it('fetches <issuer>/.well-known/jwks.json and caches it', async () => {
    const t = setup();
    await t.service.keysFor(ISSUER, 'k1');
    await t.service.keysFor(ISSUER, 'k1');
    expect(t.requested).toEqual([`${ISSUER}/.well-known/jwks.json`]);
    t.advance(JWKS_TTL_MS);
    await t.service.keysFor(ISSUER, 'k1');
    expect(t.requested).toHaveLength(2);
  });

  it('refetches once for an unknown kid, at most every 30 s', async () => {
    const t = setup();
    await t.service.keysFor(ISSUER, 'k1');
    t.serve(['k1', 'k2']);
    // Too soon after the last fetch: the cached set is returned.
    expect((await t.service.keysFor(ISSUER, 'k2')).keys.map((k) => k.kid)).toEqual(['k1']);
    t.advance(JWKS_REFETCH_MIN_INTERVAL_MS);
    expect((await t.service.keysFor(ISSUER, 'k2')).keys.map((k) => k.kid)).toEqual(['k1', 'k2']);
    expect(t.requested).toHaveLength(2);
  });

  it('shares one request between concurrent callers', async () => {
    const t = setup();
    await Promise.all([t.service.keysFor(ISSUER, 'k1'), t.service.keysFor(ISSUER, 'k1')]);
    expect(t.requested).toHaveLength(1);
  });

  it('uses a pinned key set without any request', async () => {
    const t = setup({ [ISSUER]: { keys: [key('pinned')] } });
    expect((await t.service.keysFor(ISSUER, 'other')).keys[0]?.kid).toBe('pinned');
    expect(t.requested).toEqual([]);
  });

  it('refuses an untrusted origin, and an answer that is not a JWK Set', async () => {
    const t = setup();
    await expect(t.service.keysFor('https://evil.example', null)).rejects.toBeInstanceOf(
      IssuerKeysUnavailableError,
    );
    expect(t.requested).toEqual([]);
    const bad = new IssuerJwksService(
      { trustedOrigins: new Set([ISSUER]), pinnedJwks: new Map() },
      async () => Response.json({ nope: true }),
      () => 0,
    );
    await expect(bad.keysFor(ISSUER, null)).rejects.toThrow(/not a JWK Set/);
  });
});
