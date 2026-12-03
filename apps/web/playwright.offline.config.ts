import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright config for the workshop's offline fallback (#655, item 5):
 *
 *   OFFLINE_VIDEO_DIR=<folder outside the repository> \
 *     pnpm --filter @oci/web exec playwright test -c playwright.offline.config.ts
 *
 * Runs `e2e/_offline-fallback.spec.ts` only, against the offline stack of
 * `infra/local/docker-compose.offline.yml` (web on 127.0.0.1:3655), which it
 * does not start. Separate from `playwright.config.ts` because that one wipes
 * test rows through `docker exec oci-postgres`, a container of the other local
 * stack, and because this walk writes objects the run sheet names with fixed
 * slugs: it is meant to run once, on a freshly seeded stack.
 *
 * Procedure: docs/runbooks/workshop-2026-12-offline.md.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: '_offline-fallback.spec.ts',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  // Session 3 has 180 readings and 3b the arbitration of every disagreement.
  timeout: 20 * 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  outputDir: 'test-results/offline-fallback',
  use: {
    baseURL: process.env.PW_BASE_URL ?? 'http://localhost:3655',
    locale: 'fr-FR',
    actionTimeout: 30_000,
    navigationTimeout: 30_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
  ],
});
