import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHALLENGE_PLATFORM_ORIGIN, loadVerifyConfig } from './verify.config.js';

/** #631 — the trusted-issuer allowlist and pinned key sets. */

describe('loadVerifyConfig (#631)', () => {
  it('defaults to this platform and the challenge platform', () => {
    const c = loadVerifyConfig({ OCI_API_URL: 'https://dev.oci.ai4h.net/' });
    expect([...c.trustedOrigins]).toEqual(['https://dev.oci.ai4h.net', CHALLENGE_PLATFORM_ORIGIN]);
    expect(c.pinnedJwks.size).toBe(0);
  });

  it('takes TRUSTED_ARTEFACT_ISSUERS as the whole list', () => {
    const c = loadVerifyConfig({
      OCI_API_URL: 'https://oci.ai4h.net',
      TRUSTED_ARTEFACT_ISSUERS: ' https://a.example , https://b.example:8443 ',
    });
    expect([...c.trustedOrigins]).toEqual(['https://a.example', 'https://b.example:8443']);
  });

  it.each([
    ['http://a.example', /must be https/],
    ['https://a.example/path', /must be an origin/],
    ['https://user@a.example', /must be an origin/],
    ['not-a-url', /is not a URL/],
  ])('refuses %s', (entry, error) => {
    expect(() => loadVerifyConfig({ TRUSTED_ARTEFACT_ISSUERS: entry })).toThrow(error);
  });

  it('allows http for a loopback host only', () => {
    expect([
      ...loadVerifyConfig({ TRUSTED_ARTEFACT_ISSUERS: 'http://localhost:3000' }).trustedOrigins,
    ]).toEqual(['http://localhost:3000']);
  });

  it('reads pinned key sets, only for trusted origins', () => {
    const dir = mkdtempSync(join(tmpdir(), 'verify-config-'));
    const file = join(dir, 'pins.json');
    writeFileSync(file, JSON.stringify({ 'https://a.example': { keys: [{ kid: 'k' }] } }));
    const c = loadVerifyConfig({
      TRUSTED_ARTEFACT_ISSUERS: 'https://a.example',
      ARTEFACT_ISSUER_JWKS_FILE: file,
    });
    expect(c.pinnedJwks.get('https://a.example')?.keys).toEqual([{ kid: 'k' }]);
    expect(() =>
      loadVerifyConfig({
        TRUSTED_ARTEFACT_ISSUERS: 'https://b.example',
        ARTEFACT_ISSUER_JWKS_FILE: file,
      }),
    ).toThrow(/not in TRUSTED_ARTEFACT_ISSUERS/);
  });
});
