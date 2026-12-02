import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Page } from '@playwright/test';

/**
 * "Use this dataset" (#826): the mlcroissant lines on the dataset page.
 *
 * Runs against the seeded `idrid-grading-demo` (PUBLIC, hosted files) and
 * skips where it is not seeded or the catalog API is not reachable, like
 * `dataset-files.spec.ts`. That the served manifest actually loads with
 * mlcroissant is checked in `apps/worker-eval/tests/test_croissant_loads.py`.
 */

const SLUG = 'idrid-grading-demo';
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function gotoDataset(page: Page) {
  const response = await page.goto(`/catalog/${SLUG}`);
  test.skip(response?.status() === 404, `${SLUG} is not seeded in this environment`);
  const unavailable = await page.getByText('Catalog unavailable', { exact: false }).count();
  test.skip(unavailable > 0, 'catalog API is not reachable from this environment');
}

test('a public dataset shows the lines that load it from its Croissant URL', async ({
  page,
  request,
}) => {
  await gotoDataset(page);
  await expect(page.getByRole('heading', { name: 'Use this dataset', exact: true })).toBeVisible();

  const code = page.getByTestId('use-dataset-code');
  await expect(code).toContainText('import mlcroissant as mlc');
  await expect(code).toContainText(`/v2/catalog/datasets/${SLUG}/croissant`);
  await expect(page.getByText('pip install mlcroissant')).toBeVisible();

  // The URL in the code serves the manifest as the loaders read it.
  const url = /mlc\.Dataset\(jsonld="([^"]+)"\)/.exec((await code.textContent()) ?? '')?.[1];
  expect(url).toBeTruthy();
  const manifest = (await (await request.get(url!)).json()) as {
    '@context': Record<string, unknown>;
    distribution: Array<Record<string, unknown>>;
  };
  expect(manifest['@context'].recordSet).toBe('cr:recordSet');
  expect(manifest.distribution[0]?.['@type']).toBe('cr:FileObject');
  expect(String(manifest.distribution[0]?.contentUrl)).toMatch(/^https?:\/\//);
  expect(String(manifest.distribution[0]?.sha256)).toMatch(/^[0-9a-f]{64}$/);

  await expect(page).toHaveTitle(/OCI/);
  expect((await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations).toEqual([]);
});

test('the copy button copies the code and says so', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'clipboard permissions are a Chromium feature');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await gotoDataset(page);
  await page.getByRole('button', { name: 'Copy code' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('import mlcroissant as mlc');
});

test('files without a checksum are named instead of lines that would fail', async ({
  page,
  request,
}) => {
  const api = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3000';
  const slug = `e2e-nochecksum-${Date.now()}`;
  const auth = { Authorization: 'Bearer dev:e2e-checksum-host:host' };
  const created = await request.post(`${api}/v2/catalog/datasets`, {
    headers: auth,
    data: { slug, name: 'No checksum', visibility: 'PUBLIC' },
  });
  test.skip(!created.ok(), `catalog API not reachable (${created.status()})`);
  const published = await request.post(`${api}/v2/catalog/datasets/${slug}/versions`, {
    headers: auth,
    data: {
      version: '1.0.0',
      croissant: {
        '@context': { '@vocab': 'https://schema.org/', cr: 'http://mlcommons.org/croissant/' },
        '@type': 'sc:Dataset',
        'dct:conformsTo': 'http://mlcommons.org/croissant/1.1',
        name: 'No checksum',
        description: 'A referenced file without a checksum.',
        license: 'https://creativecommons.org/licenses/by/4.0/',
        url: 'https://example.org/',
        creator: [{ '@type': 'sc:Organization', name: 'E2E' }],
        datePublished: '2026-12-02',
        version: '1.0.0',
        distribution: [
          {
            '@type': 'cr:FileObject',
            '@id': 'archive',
            name: 'data.zip',
            encodingFormat: 'application/zip',
            contentUrl: 'https://example.org/data.zip',
          },
        ],
      },
    },
  });
  expect(published.ok(), await published.text()).toBe(true);

  await page.goto(`/catalog/${slug}`);
  const note = page.getByTestId('use-dataset-missing-checksums');
  await expect(note).toContainText('need a checksum');
  await expect(note.getByRole('listitem')).toHaveText(['data.zip']);
  await expect(page.getByTestId('use-dataset-code')).toHaveCount(0);
  await expect(page).toHaveTitle(/OCI/);
  expect((await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()).violations).toEqual([]);
});
