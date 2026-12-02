import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Page } from '@playwright/test';

/**
 * Splits (#827): a host assigns files to training, validation and test in
 * the publish wizard, and the dataset page shows the files per split. The
 * files are referenced (upstream URLs), so nothing is uploaded.
 */

const HOST = '00000000-0000-4f00-8000-000000000f27';
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function signInAs(page: Page, user: string, roles: string) {
  await page.goto('/signin?callbackUrl=%2Fdashboard');
  await page.getByLabel('User').fill(user);
  await page.getByLabel('Roles').fill(roles);
  await page.getByRole('button', { name: /sign in.*local dev/i }).click();
  await expect(page).toHaveURL(/\/(dashboard)?$/);
}

test('a host declares splits in the wizard and the page counts the files per split', async ({
  page,
}) => {
  const stamp = Date.now();
  const slug = `e2e-splits-${stamp}`;
  await signInAs(page, HOST, 'host');
  await page.goto('/catalog/new');
  await page.getByLabel('Slug').fill(slug);
  await page.getByLabel('Name').fill(`Splits ${stamp}`);
  await page.getByRole('radio', { name: 'Public' }).check();
  await page.getByRole('button', { name: /create draft/i }).click();
  await expect(page).toHaveURL(new RegExp(`/catalog/${slug}/publish$`));

  await page.getByLabel('Dataset name').fill(`Splits ${stamp}`);
  await page
    .getByLabel('Description')
    .fill('A dataset whose files are assigned to training, validation and test splits.');
  await page.getByLabel('Homepage').fill('https://example.org/');
  await page.getByRole('button', { name: /^Next:.*Creators/ }).click();
  await page.locator('#wiz-creator-0-name').fill('Split Test Author');
  await page.getByRole('button', { name: /^Next:.*Biomedical context/ }).click();
  await page.getByRole('button', { name: /^Next:.*Provenance/ }).click();
  await page.getByRole('button', { name: /^Next:.*Data use/ }).click();
  await page.getByRole('button', { name: /^Next:.*Distributions/ }).click();

  const files = [
    ['train-a', 'training'],
    ['train-b', 'training'],
    ['val-a', 'validation'],
    ['test-a', 'test'],
  ] as const;
  for (const [i, [id, split]] of files.entries()) {
    await page.getByRole('button', { name: 'Add distribution' }).click();
    await page.locator(`#wiz-dist-${i}-id`).fill(id);
    await page.locator(`#wiz-dist-${i}-name`).fill(`${id}.csv`);
    await page.locator(`#wiz-dist-${i}-fmt`).fill('text/csv');
    await page.locator(`#wiz-dist-${i}-url`).fill(`https://example.org/${id}.csv`);
    await page.locator(`#wiz-dist-${i}-split`).selectOption(split);
  }
  await expect(page.getByLabel('Split').first()).toBeVisible();
  expect((await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations).toEqual([]);

  await page.getByRole('button', { name: /^Next:.*Review/ }).click();
  await page.getByRole('button', { name: 'Publish version' }).click();
  await expect(page).toHaveURL(new RegExp(`/catalog/${slug}$`), { timeout: 15_000 });

  const splits = page.getByTestId('dataset-splits');
  await expect(page.getByRole('heading', { name: 'Splits', exact: true })).toBeVisible();
  await expect(splits.getByRole('listitem')).toHaveCount(3);
  await expect(splits.getByRole('listitem').nth(0)).toContainText('Training');
  await expect(splits.getByRole('listitem').nth(0)).toContainText('2 files');
  await expect(splits.getByRole('listitem').nth(1)).toContainText('Validation');
  await expect(splits.getByRole('listitem').nth(2)).toContainText('Test');
  await expect(splits.getByRole('listitem').nth(2)).toContainText('1 file');

  await expect(page).toHaveTitle(/OCI/);
  expect((await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations).toEqual([]);
});
