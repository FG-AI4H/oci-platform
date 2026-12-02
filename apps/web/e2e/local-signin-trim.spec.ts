import { test, expect } from '@playwright/test';

/**
 * Local sign-in trims the user name and roles (#841). A pasted name with a
 * space around it used to sign in as another person. Local stacks only: the
 * deployed environments sign in through the identity provider.
 */

test('a name with spaces around it signs in as the trimmed name', async ({ page }) => {
  const user = `trim-${Date.now()}`;
  await page.goto('/signin?callbackUrl=%2Fsettings');
  await page.getByLabel('User').fill(`  ${user} `);
  await page.getByLabel('Roles').fill(' Annotator , host ');
  await page.getByRole('button', { name: /sign in.*local dev/i }).click();
  await expect(page).toHaveURL(/\/(settings|dashboard|$)/);

  const session = (await (await page.request.get('/api/auth/session')).json()) as {
    user?: { name?: string };
    groups?: string[];
  };
  expect(session.user?.name).toBe(user);
});

test('a name made only of spaces is refused', async ({ page }) => {
  await page.goto('/signin?callbackUrl=%2Fsettings');
  await page.getByLabel('User').fill('   ');
  await page.getByLabel('Roles').fill('annotator');
  await page.getByRole('button', { name: /sign in.*local dev/i }).click();
  await expect(page).toHaveURL(/\/signin/);
  const session = (await (await page.request.get('/api/auth/session')).json()) as {
    user?: unknown;
  } | null;
  expect(session?.user).toBeUndefined();
});
