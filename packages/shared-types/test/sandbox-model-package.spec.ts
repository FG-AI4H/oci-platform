import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  SANDBOX_MODEL_PACKAGE_SECTIONS,
  SandboxModelPackageSchema,
  UnsignedSandboxModelPackageSchema,
  sandboxModelPackageJsonSchema,
} from '../src/sandbox-model-package.js';

const root = join(import.meta.dirname, '..');
const readJson = (path: string): unknown => JSON.parse(readFileSync(join(root, path), 'utf8'));
const unsigned = readJson('fixtures/sandbox-model-package/example-unsigned.json') as Record<
  string,
  unknown
>;
const signature = {
  alg: 'ES256',
  kid: 'test-key',
  jws: 'eyJhbGciOiJFUzI1NiJ9.e30.c2ln',
  jcs_sha256: 'a'.repeat(64),
};

describe('SandboxModelPackageSchema (#630)', () => {
  it('parses the example package, unsigned and signed', () => {
    expect(UnsignedSandboxModelPackageSchema.parse(unsigned).profile).toBe(
      'aiforgood-sandbox-model-package/0.1',
    );
    expect(SandboxModelPackageSchema.safeParse({ ...unsigned, signature }).success).toBe(true);
  });

  it('refuses the profile name ADR-0023 first used', () => {
    const r = UnsignedSandboxModelPackageSchema.safeParse({
      ...unsigned,
      profile: 'oci-sandbox-model-package/0.1',
    });
    expect(r.success).toBe(false);
  });

  it('refuses the upper-case status the ADR wrote and the fork does not emit', () => {
    expect(
      UnsignedSandboxModelPackageSchema.safeParse({ ...unsigned, status: 'WITHDRAWN' }).success,
    ).toBe(false);
  });

  it('refuses a signature in another algorithm', () => {
    const r = SandboxModelPackageSchema.safeParse({
      ...unsigned,
      signature: { ...signature, alg: 'HS256' },
    });
    expect(r.success).toBe(false);
  });

  it.each(SANDBOX_MODEL_PACKAGE_SECTIONS)('requires the %s section', (section) => {
    const copy = Object.fromEntries(Object.entries(unsigned).filter(([k]) => k !== section));
    expect(UnsignedSandboxModelPackageSchema.safeParse(copy).success).toBe(false);
  });

  it('accepts a member this version does not know (verify the raw document, not the parsed one)', () => {
    expect(UnsignedSandboxModelPackageSchema.safeParse({ ...unsigned, extra: 1 }).success).toBe(
      true,
    );
  });
});

describe('packages signed by the AI for Good challenge platform (#630)', () => {
  // Served by the fork's /api/public/model-packages/<id>/package.json at the
  // top of its WP stack; see fixtures/sandbox-model-package/README.md.
  it.each(['fork-signed-package.json', 'fork-signed-package-minimal.json'])('parses %s', (file) => {
    const parsed = SandboxModelPackageSchema.safeParse(
      readJson(`fixtures/sandbox-model-package/${file}`),
    );
    expect(parsed.error?.issues).toBeUndefined();
  });
});

describe('committed JSON Schema (#630)', () => {
  it('matches the Zod schema; run `pnpm --filter @oci/shared-types schema:write` if not', () => {
    const committed = readJson('schemas/sandbox-model-package-0.1.schema.json');
    expect(committed).toEqual(sandboxModelPackageJsonSchema());
  });
});
