import { expect, test } from '@playwright/test';

/**
 * The machine-readable definition of an annotation campaign (#822): linked
 * from the campaign page, served under the web origin with the session, a
 * Croissant Tasks TaskProblem with no reader identity.
 *
 * Pre-conditions: docker compose + API on :3000 + web on :3001, and the demo
 * seed (the `idrid-dr-grading` campaign).
 */

test.use({ locale: 'en-GB' });

test('the campaign page links its definition, served with the session', async ({ page }) => {
  await page.goto('/signin?callbackUrl=%2Fdashboard');
  await page.locator('#signin-user').fill('e2e-campaign-reader');
  await page.locator('#signin-roles').fill('campaign-manager');
  await page.locator('#signin-roles').press('Enter');
  await page.waitForURL(/\/dashboard/);

  await page.goto('/annotation/campaigns/idrid-dr-grading');
  const link = page.getByRole('link', { name: 'Croissant Tasks (JSON-LD)' });
  await expect(link).toHaveAttribute('href', '/annotation/campaigns/idrid-dr-grading/task.jsonld');

  const res = await page.request.get('/annotation/campaigns/idrid-dr-grading/task.jsonld');
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('application/ld+json');
  const doc = (await res.json()) as Record<string, unknown>;
  expect(doc['@type']).toBe('croissant:TaskProblem');
  expect(doc['schema:identifier']).toBe('idrid-dr-grading');
  expect(doc['croissant:input']).toMatchObject({ 'schema:identifier': 'idrid-grading-demo' });
  expect(doc).toHaveProperty('rai:annotationsPerItem');
});
