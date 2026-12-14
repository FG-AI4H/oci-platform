import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

/**
 * #631 — `/verify` against the real API: paste the challenge platform's signed
 * package and see "valid"; paste a tampered copy and see "not valid".
 *
 * The package is the one the challenge platform signed for #630; its issuer is
 * `https://api.example.org`, which no test can reach. Start the API with that
 * issuer trusted and its key pinned:
 *
 *   TRUSTED_ARTEFACT_ISSUERS=http://localhost:3000,https://api.example.org \
 *   ARTEFACT_ISSUER_JWKS_FILE=$PWD/apps/web/e2e/fixtures/verify-issuer-pins.json \
 *   OCI_ENV=local pnpm --filter @oci/api dev
 *
 * Without it the signature tests skip; the rest still run. Without the pin
 * the API can't fetch the issuer's keys (502); without the trust the issuer
 * isn't recognised at all (200, `issuer: null`, never a verdict on the key).
 */

const API = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3000';
// The package the challenge platform signed (#630), from @oci/shared-types.
const FIXTURE = resolve(
  process.cwd(),
  '../../packages/shared-types/fixtures/sandbox-model-package/fork-signed-package.json',
);
const forkPackage = JSON.parse(readFileSync(FIXTURE, 'utf8')) as Record<string, unknown>;
// The fixture's issuer: the origin of its `id`, which no test can reach.
const FIXTURE_ISSUER = 'https://api.example.org';

function tampered(): Record<string, unknown> {
  const copy = structuredClone(forkPackage);
  (copy.rightsAndTrust as Record<string, unknown>).licence = 'CC0-1.0';
  return copy;
}

test.describe('verify a signed artefact (#631)', () => {
  test('the page is public and linked from the footer', async ({ page }) => {
    await page.goto('/');
    await page
      .getByRole('contentinfo')
      .getByRole('link', { name: 'Verify a signed artefact' })
      .click();
    await expect(page).toHaveURL(/\/verify$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Verify a signed artefact' }),
    ).toBeVisible();
  });

  test.describe('with the fixture issuer pinned', () => {
    test.beforeAll(async ({ request }) => {
      const probe = await request.post(`${API}/v2/verify`, {
        data: { document: forkPackage },
        headers: { 'x-forwarded-for': '192.0.2.250' },
      });
      // A 200 alone doesn't say the issuer is trusted: an untrusted one is a
      // 200 too, with `issuer: null`. Only a recognised issuer means the
      // signature tests can pass; a wrong verdict past this point is a failure.
      const recognised =
        probe.status() === 200 &&
        ((await probe.json()) as { issuer: string | null }).issuer === FIXTURE_ISSUER;
      test.skip(
        !recognised,
        'API not started with the fixture issuer trusted and pinned (see the comment at the top of this file).',
      );
    });

    test('paste the fixture package: valid', async ({ page }) => {
      await page.goto('/verify');
      await page.getByLabel('Or paste the JSON').fill(JSON.stringify(forkPackage));
      await page.getByRole('button', { name: 'Verify' }).click();

      const result = page.getByRole('region', { name: 'Verification result' });
      await expect(result.getByRole('heading', { name: 'Valid signature' })).toBeVisible();
      await expect(result).toHaveAttribute('data-verdict', 'valid');
      await expect(result).toContainText('https://api.example.org');
      await expect(result).toContainText('Model package');
      await expect(result).toContainText(
        'https://api.example.org/api/public/challenges/1/datasets/1/croissant.jsonld',
      );
    });

    test('paste a tampered copy: not valid, with the reason', async ({ page }) => {
      await page.goto('/verify');
      await page.getByLabel('Or paste the JSON').fill(JSON.stringify(tampered()));
      await page.getByRole('button', { name: 'Verify' }).click();

      const result = page.getByRole('region', { name: 'Verification result' });
      await expect(result.getByRole('heading', { name: 'Not valid' })).toBeVisible();
      await expect(result).toHaveAttribute('data-verdict', 'invalid');
      await expect(result).toContainText(/changed after signing|jcs_sha256 does not match/);
    });
  });

  test('a URL on an untrusted origin is refused and the value is kept', async ({ page }) => {
    await page.goto('/verify');
    const url = 'https://untrusted.example/api/public/model-packages/1/package.json';
    await page.getByLabel('URL of the artefact').fill(url);
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page.getByText(/is not a trusted issuer/)).toBeVisible();
    await expect(page.getByLabel('URL of the artefact')).toHaveValue(url);
  });

  test('text that is not JSON is refused before anything is sent', async ({ page }) => {
    await page.goto('/verify');
    await page.getByLabel('Or paste the JSON').fill('{ not json');
    await page.getByRole('button', { name: 'Verify' }).click();
    await expect(page.getByText('The pasted text is not valid JSON.')).toBeVisible();
  });
});
