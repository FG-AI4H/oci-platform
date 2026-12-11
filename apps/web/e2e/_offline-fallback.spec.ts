import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Download,
  type Page,
} from '@playwright/test';

/**
 * The workshop's offline fallback (#655, item 5): Thursday's sessions 1 to
 * 4b of the run sheet (`docs/runbooks/workshop-2026-12.md`), in French, with
 * the run sheet's roles, against the offline stack of
 * `infra/local/docker-compose.offline.yml`. One screen recording per
 * session, written to OFFLINE_VIDEO_DIR as `session-<n>-<slug>.webm`.
 *
 * Diagnostic, not regression coverage: the leading underscore keeps it out of
 * `playwright.config.ts`; it has its own config, `playwright.offline.config.ts`.
 * It runs once, in order, on a freshly seeded stack (the run sheet's slugs
 * are fixed): docs/runbooks/workshop-2026-12-offline.md.
 *
 * Every request the browser makes to anything but the stack on 127.0.0.1 is
 * refused and listed; each session fails if there is one. The containers
 * themselves have no route out (`internal: true`).
 *
 * Accounts: the stack runs with OCI_ENV=local, so the sign-in form takes a
 * user name and the groups, with no password. The names below are the
 * run sheet's roles, not people.
 */

const OUT = resolve(process.env.OFFLINE_VIDEO_DIR ?? 'test-results/offline-fallback/videos');
const PROFILE = resolve(process.cwd(), '../../packages/database/seed/profiles/radiology-workshop');
const DATASET = 'nih-chestxray14-workshop';
const TASK = 'nih-chestxray14-finding';
const CAMPAIGN = 'nih-chestxray14-reading';
const METHOD = 'oci-predictions-scoring';
const VIEWPORT = { width: 1280, height: 800 };
/** Hosts the browser may reach: the stack, through the gateway (and minio.localhost). */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

/** The run sheet's roles. */
const ROLE = {
  presenter: { user: 'presentateur', roles: 'regulator,task-supervisor' },
  manager: { user: 'responsable-lecture', roles: 'campaign-manager,host,participant' },
  pairA: { user: 'binome-1', roles: 'campaign-manager,host,participant' },
  pairB: { user: 'binome-2', roles: 'campaign-manager,host,participant' },
  readers: [
    { user: 'lecteur-1', roles: 'annotator,participant' },
    { user: 'lecteur-2', roles: 'annotator,participant' },
    { user: 'lecteur-3', roles: 'annotator,participant' },
  ],
  arbiter: { user: 'arbitre', roles: 'arbitration-annotator,participant' },
  reviewer: { user: 'relecteur-methodes', roles: 'evaluation-reviewer,participant' },
  authority: { user: 'autorite', roles: 'regulator' },
} as const;

type Account = { user: string; roles: string };

/** The hidden reference labels, to make the readers' answers realistic. */
const TRUTH: Map<string, string> = new Map(
  readFileSync(join(PROFILE, 'reference-labels.hidden.csv'), 'utf8')
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => line.split(',') as [string, string]),
);

const blocked: string[] = [];

test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  mkdirSync(OUT, { recursive: true });
});

test.afterAll(() => {
  // Playwright's own copies; each session's video was saved under its name.
  rmSync(join(OUT, '.raw'), { recursive: true, force: true });
  writeFileSync(
    join(OUT, 'blocked-requests.json'),
    `${JSON.stringify({ checkedAt: new Date().toISOString(), blocked }, null, 2)}\n`,
  );
});

// --- helpers -----------------------------------------------------------------

/** A browser context that refuses, and lists, anything outside the stack. */
async function newContext(browser: Browser, video: boolean): Promise<BrowserContext> {
  const context = await browser.newContext({
    locale: 'fr-FR',
    viewport: VIEWPORT,
    acceptDownloads: true,
    ...(video ? { recordVideo: { dir: join(OUT, '.raw'), size: VIEWPORT } } : {}),
  });
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (LOCAL_HOSTS.has(url.hostname) || url.hostname.endsWith('.localhost'))
      return route.continue();
    blocked.push(route.request().url());
    return route.abort('internetdisconnected');
  });
  return context;
}

/** Runs one session in a recorded context and saves its video. */
async function recordSession(
  browser: Browser,
  name: string,
  walk: (camera: Page) => Promise<void>,
): Promise<void> {
  const before = blocked.length;
  const context = await newContext(browser, true);
  const camera = await context.newPage();
  try {
    await walk(camera);
    await pause(camera, 2_000);
  } finally {
    const video = camera.video();
    await context.close();
    if (video) await video.saveAs(join(OUT, `${name}.webm`));
  }
  expect(blocked.slice(before), 'requests to the internet').toEqual([]);
}

/** Leaves the screen still long enough to be read on the recording. */
async function pause(page: Page, ms = 1_200): Promise<void> {
  await page.waitForTimeout(ms);
}

async function signIn(page: Page, account: Account): Promise<void> {
  // A response still in flight can set the session cookie again after it was
  // cleared, and the sign-in page then redirects to the dashboard: try again.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.context().clearCookies();
    await page.goto('/signin?callbackUrl=%2Fdashboard');
    if (await page.getByLabel('Utilisateur').isVisible()) break;
    await page.waitForTimeout(500);
  }
  await page.getByLabel('Utilisateur').fill(account.user);
  await page.getByLabel('Rôles').fill(account.roles);
  await pause(page, 600);
  await page.getByRole('button', { name: /se connecter.*développement local/i }).click();
  await page.waitForURL(/\/dashboard/);
}

/** A page of its own, not recorded, for the people off camera. */
async function offCamera(browser: Browser, account: Account): Promise<Page> {
  const page = await (await newContext(browser, false)).newPage();
  await signIn(page, account);
  return page;
}

function hash(text: string): number {
  return createHash('sha256').update(text).digest().readUInt32BE(0);
}

/** The image a reading task shows, from its signed address. */
async function imageOnScreen(page: Page): Promise<string | null> {
  const img = page.getByRole('img', { name: /image à lire/i });
  await expect(img).toBeVisible();
  await expect
    .poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0))
    .toBe(true);
  const src = (await img.getAttribute('src')) ?? '';
  const match = /\/([0-9]{8}_[0-9]{3})\.png/.exec(decodeURIComponent(src));
  return match?.[1] ?? null;
}

/**
 * One reader's answer: the reference label, wrong for a share of the images
 * that depends on the reader, « Non interprétable » now and then.
 */
/** Per reader, the share of images (in %) read wrongly. */
const ERROR_RATE = new Map([
  [1, 8],
  [2, 12],
  [3, 15],
]);

function answerOf(reader: number, imageId: string | null): '0' | '1' | '2' {
  const h = hash(`${reader}:${imageId ?? Math.random()}`) % 100;
  if (reader === 3 && h === 99) return '0';
  const truth = imageId ? TRUTH.get(imageId) : undefined;
  const present = truth === '1';
  const wrong = h < (ERROR_RATE.get(reader) ?? 0);
  return present !== wrong ? '2' : '1';
}

/** Reads until the queue is empty, or `max` readings. Returns the count. */
async function read(page: Page, reader: number, max = Infinity): Promise<number> {
  await page.goto(`/annotation/campaigns/${CAMPAIGN}/annotate`);
  let done = 0;
  const start = page.getByRole('button', { name: /^commencer( la tâche suivante)?$/i });
  while (done < max) {
    await start.first().click();
    const nothing = page.getByText(/Aucune tâche ne vous attend pour le moment/);
    const img = page.getByRole('img', { name: /image à lire/i });
    await expect(nothing.or(img)).toBeVisible();
    if (await nothing.isVisible()) break;
    const acknowledge = page.getByRole('checkbox', { name: /J’ai lu les consignes en vigueur/ });
    if (await acknowledge.isVisible()) await acknowledge.check();
    const answer = answerOf(reader, await imageOnScreen(page));
    await page.keyboard.press(answer);
    await page.getByRole('button', { name: /^Valider/ }).click();
    await expect(page.getByText('Votre réponse a été enregistrée.')).toBeVisible();
    done += 1;
  }
  return done;
}

/** Arbitrates until the queue is empty: the reference label, with a reason. */
async function arbitrate(page: Page, max = Infinity): Promise<number> {
  await page.goto(`/annotation/campaigns/${CAMPAIGN}/annotate`);
  let done = 0;
  const start = page.getByRole('button', { name: /^commencer( la tâche suivante)?$/i });
  while (done < max) {
    await start.first().click();
    const nothing = page.getByText(/Aucune tâche ne vous attend pour le moment/);
    const answers = page.getByText('Réponses des lecteurs');
    await expect(nothing.or(answers)).toBeVisible();
    if (await nothing.isVisible()) break;
    const acknowledge = page.getByRole('checkbox', { name: /J’ai lu les consignes en vigueur/ });
    if (await acknowledge.isVisible()) await acknowledge.check();
    const imageId = await imageOnScreen(page);
    const present = imageId ? TRUTH.get(imageId) === '1' : false;
    await page.getByRole('radio', { name: present ? 'Présent' : 'Absent' }).check();
    await page
      .getByLabel(/^Justification/)
      .fill(
        present
          ? 'Épanchement visible : émoussement du cul-de-sac costodiaphragmatique.'
          : 'Culs-de-sac libres, pas d’épanchement visible.',
      );
    await page.getByRole('button', { name: /^Valider/ }).click();
    await expect(page.getByText('Votre réponse a été enregistrée.')).toBeVisible();
    done += 1;
  }
  return done;
}

/** Saves a download into OUT/files and returns its path. */
async function keep(download: Download): Promise<string> {
  const path = join(OUT, 'files', download.suggestedFilename());
  await download.saveAs(path);
  return path;
}

async function declareModel(
  page: Page,
  slug: string,
  intendedUse: { purpose: string; pathway: string; settings: string[] },
): Promise<void> {
  await page.goto('/models');
  await page.getByRole('link', { name: 'Déclarer un modèle' }).first().click();
  await page.locator('#mc-slug').fill(slug);
  await page.locator('#mc-version').fill('1.0.0');
  await page.locator('#mc-modelClass').selectOption('classical');
  await page.locator('#mc-modelDeveloper').fill('Atelier de radiologie');
  await page.locator('#mc-developerContact').fill('atelier@example.org');
  await page
    .locator('#mc-architectureSummary')
    .fill('Réseau convolutif sur radiographies, exercice de l’atelier.');
  await page.getByRole('button', { name: /^Étape suivante/ }).click();

  await page.locator('#mc-medicalPurpose').selectOption(intendedUse.purpose);
  await page.locator('#mc-bodySystemOrSite').fill('Thorax');
  await page.locator('#mc-populationDescription').fill('Adultes, radiographie de face.');
  await page.getByRole('checkbox', { name: 'Radiologue' }).check();
  for (const setting of intendedUse.settings) {
    await page.getByRole('checkbox', { name: setting }).check();
  }
  await page.getByRole('radio', { name: intendedUse.pathway }).check();
  await page.locator('#mc-foreseeableMisuse').fill('Utilisation chez l’enfant.');
  await page.locator('#mc-contraindications').fill('Radiographies de profil.');
  await pause(page);
}

async function toReviewAndSave(page: Page, slug: string): Promise<void> {
  for (let i = 0; i < 3; i += 1) {
    await page.getByRole('button', { name: /^Étape suivante/ }).click();
    await pause(page, 500);
  }
  await page.getByRole('button', { name: /^Enregistrer le brouillon$/ }).click();
  await page.waitForURL(new RegExp(`/models/${slug}$`));
  await expect(page.getByRole('heading', { level: 1, name: slug })).toBeVisible();
}

const tier = (page: Page) => page.getByTestId('derived-risk-tier').filter({ visible: true });

/** Submits a predictions file, linked to a card; returns the result's address. */
async function submitPredictions(
  page: Page,
  file: string,
  methodName: string,
  cardSlug: string,
): Promise<string> {
  await page.goto(`/evaluation/${TASK}/submit`);
  await page.getByLabel('Nom de la méthode').fill(methodName);
  await page.getByLabel('Fichier de prédictions').setInputFiles(file);
  await page.getByRole('button', { name: 'Vérifier le format' }).click();
  await expect(page.getByRole('heading', { name: 'Le format est valide' })).toBeVisible();
  await pause(page);
  const cards = page.getByLabel('Fiche de modèle');
  const option = cards.locator('option').filter({ hasText: cardSlug }).first();
  await cards.selectOption((await option.getAttribute('value')) ?? '');
  await page.getByRole('button', { name: 'Soumettre à la notation' }).click();
  await page.waitForURL(new RegExp(`/evaluation/${TASK}/submissions/[^/]+$`));
  return new URL(page.url()).pathname;
}

async function untilScored(page: Page): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    if (await page.getByRole('heading', { name: 'Résultats par classe' }).isVisible()) return;
    await page.waitForTimeout(1_500);
    await page.reload();
  }
  await expect(page.getByRole('heading', { name: 'Résultats par classe' })).toBeVisible();
}

// --- the sessions -------------------------------------------------------------

/** The teaching files, as downloaded in session 2. */
const files = new Map<string, string>();
const teachingFile = (name: string): string => files.get(name) ?? join(OUT, 'files', name);
const results: Record<'a' | 'b', string> = { a: '', b: '' };

test('session 1: use case', async ({ browser }) => {
  await recordSession(browser, 'session-1-cas-usage', async (page) => {
    await signIn(page, ROLE.presenter);

    // 1.2 From a use case: brain CT finds nothing; chest X-ray finds the workshop.
    await page.goto('/');
    await page
      .getByRole('link', { name: /Partir d’un cas d’usage/ })
      .first()
      .click();
    await page.getByLabel('Affection ou région anatomique').fill('cerveau');
    await page.getByLabel('Type de données').fill('CT');
    await page.getByRole('button', { name: 'Afficher les propositions' }).click();
    await pause(page, 2_000);
    await page.getByLabel('Affection ou région anatomique').fill('chest');
    await page.getByLabel('Type de données').fill('X-ray');
    await page.getByRole('button', { name: 'Afficher les propositions' }).click();
    await expect(page.locator(`a[href="/catalog/${DATASET}"]`).first()).toBeVisible();
    await expect(page.locator(`a[href="/evaluation/${TASK}"]`).first()).toBeVisible();
    await pause(page, 2_000);

    // 1.3 Declare the model of the use case: triage in an emergency is III.
    await declareModel(page, 'atelier-tdm-cerebral-urgences', {
      purpose: 'triage',
      pathway: 'Triage avant le clinicien',
      settings: ['Urgences'],
    });
    await expect(page.getByText(/Niveau de risque d’après vos réponses/)).toBeVisible();
    await expect(tier(page)).toHaveText(/\bIII$/);
    await pause(page, 1_500);

    // 1.4 One answer at a time: standalone diagnosis is IV; triage outside emergency II.
    await page.locator('#mc-medicalPurpose').selectOption('diagnosis');
    await page.getByRole('radio', { name: 'Autonome' }).check();
    await expect(tier(page)).toHaveText(/\bIV$/);
    await pause(page, 1_500);
    await page.locator('#mc-medicalPurpose').selectOption('triage');
    await page.getByRole('radio', { name: 'Triage avant le clinicien' }).check();
    await page.getByRole('checkbox', { name: 'Urgences' }).uncheck();
    await expect(tier(page)).toHaveText(/\bII$/);
    await pause(page, 1_500);
    await page.getByRole('checkbox', { name: 'Urgences' }).check();
    await expect(tier(page)).toHaveText(/\bIII$/);
    await page.getByRole('button', { name: /^Étape suivante/ }).click();
    await expect(page.getByText(/Motif/).filter({ visible: true }).first()).toBeVisible();
    await pause(page, 2_000);

    // 1.5 Steps 4 and 5, saved as a draft under the presenter's account.
    await page.getByRole('button', { name: /^Étape suivante/ }).click();
    await page.getByRole('button', { name: /^Étape suivante/ }).click();
    await page.getByRole('button', { name: /^Enregistrer le brouillon$/ }).click();
    await page.waitForURL(/\/models\/atelier-tdm-cerebral-urgences$/);
    await expect(page.getByText('Brouillon', { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/Niveau de risque III(?!I)/).first()).toBeVisible();
  });
});

test('session 2: dataset', async ({ browser }) => {
  await recordSession(browser, 'session-2-jeu-de-donnees', async (page) => {
    await signIn(page, ROLE.pairA);

    // 2.1 The workshop dataset: licence, attributions, provenance; the three teaching files.
    await page.goto('/catalog');
    await page.locator(`a[href="/catalog/${DATASET}"]`).first().click();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await pause(page, 2_000);
    await page.getByRole('heading', { name: 'Provenance' }).first().scrollIntoViewIfNeeded();
    await pause(page, 2_000);
    for (const name of ['model-a.csv', 'model-b.csv', 'model-c.csv']) {
      const link = page.getByRole('link', { name: new RegExp(name.replace('.', '\\.')) }).first();
      await link.scrollIntoViewIfNeeded();
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 30_000 }),
        link.click(),
      ]);
      files.set(name, await keep(download));
      await pause(page, 600);
    }

    // 2.2 A new PRIVATE record for the exam database of session 1.
    await page.goto('/catalog');
    await page.getByRole('link', { name: 'Nouveau jeu de données' }).click();
    await page.getByLabel(/^Slug/).fill('atelier-1-tdm-cerebral');
    await page.getByLabel(/^Nom/).fill('Atelier, binôme 1 : scanners cérébraux des urgences');
    await page.getByRole('radio', { name: /^Privé/ }).check();
    await pause(page);
    await page.getByRole('button', { name: /créer le brouillon/i }).click();
    await page.waitForURL(/\/catalog\/atelier-1-tdm-cerebral\/publish$/);

    // 2.3 The wizard, version 1.0.0, no files.
    await page.getByLabel(/^Nom du jeu de données/).fill('Scanners cérébraux des urgences');
    await page
      .getByLabel(/^Description/)
      .fill(
        'Scanners cérébraux sans injection réalisés aux urgences, décrits pour l’exercice ; les examens restent chez l’hôte.',
      );
    await page.getByLabel(/^Page d’accueil/).fill('https://example.org/');
    await pause(page);
    await page.getByRole('button', { name: /^Suivant\s*:/ }).click();
    await page.locator('#wiz-creator-0-name').fill('Service de radiologie');
    await pause(page);
    await page.getByRole('button', { name: /^Suivant\s*:/ }).click();
    await page
      .getByLabel(/Modalité/)
      .first()
      .fill('CT');
    await pause(page);
    await page.getByRole('button', { name: /^Suivant\s*:/ }).click();
    await page
      .getByLabel(/Nom de l’organisation/)
      .first()
      .fill('Service de radiologie de l’hôte');
    await pause(page);
    await page.getByRole('button', { name: /^Suivant\s*:/ }).click();
    await page.getByLabel(/General research use/i).check();
    await pause(page);
    await page.getByRole('button', { name: /^Suivant\s*:/ }).click();
    await pause(page);
    await page.getByRole('button', { name: /^Suivant\s*:/ }).click();
    await pause(page, 1_500);
    await page.getByRole('button', { name: 'Publier la version' }).click();
    await page.waitForURL(/\/catalog\/atelier-1-tdm-cerebral$/);
    await expect(page.getByText('1.0.0').first()).toBeVisible();
  });
});

test('session 3: reading campaign', async ({ browser }) => {
  const others = await Promise.all([
    offCamera(browser, ROLE.readers[1]),
    offCamera(browser, ROLE.readers[2]),
  ]);
  await recordSession(browser, 'session-3-campagne-de-lecture', async (page) => {
    // 3.1 The reading manager starts the campaign.
    await signIn(page, ROLE.manager);
    await page.goto(`/annotation/campaigns/${CAMPAIGN}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await pause(page, 2_000);
    await page.getByRole('button', { name: 'Lancer la campagne' }).click();
    await page.getByRole('button', { name: /confirmer : lancer la campagne/i }).click();
    await expect(page.getByRole('main').getByText('en cours', { exact: true })).toBeVisible();
    await pause(page, 1_500);

    // 3.2 to 3.3 Three readers; the first on camera, the other two at their own screens.
    await signIn(page, ROLE.readers[0]);
    const counts = await Promise.all([read(page, 1), read(others[0]!, 2), read(others[1]!, 3)]);
    expect(counts).toEqual([60, 60, 60]);

    // 3.4 The manager follows the progress.
    await signIn(page, ROLE.manager);
    await page.goto(`/annotation/campaigns/${CAMPAIGN}`);
    await page.getByText('Avancement').first().scrollIntoViewIfNeeded();
    await pause(page, 2_500);
  });
  for (const other of others) await other.context().close();
});

test('session 3b: agreement, arbitration, export', async ({ browser }) => {
  await recordSession(browser, 'session-3b-accord-arbitrage-export', async (page) => {
    // 3.6 The arbiter settles every disagreement with a reason.
    await signIn(page, ROLE.arbiter);
    const settled = await arbitrate(page);
    expect(settled).toBeGreaterThan(0);

    // 3.7 Agreement between readers.
    await signIn(page, ROLE.manager);
    await page.goto(`/annotation/campaigns/${CAMPAIGN}`);
    const card = page.locator('section').filter({
      has: page.getByRole('heading', { name: 'Accord entre lecteurs' }),
    });
    await card.first().scrollIntoViewIfNeeded();
    await expect(card.first().getByTestId('fleiss-kappa')).toHaveText(/^-?\d,\d{2}$/);
    await pause(page, 3_000);

    // 3.8 Export, CSV then JSON.
    for (const name of ['Exporter les annotations en CSV', 'Exporter les annotations en JSON']) {
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 30_000 }),
        page.getByRole('link', { name }).first().click(),
      ]);
      await keep(download);
      await pause(page);
    }
  });
});

test('session 4: evaluate', async ({ browser }) => {
  // Pair 2 plays model B at its own screen.
  const pairB = await offCamera(browser, ROLE.pairB);
  await recordSession(browser, 'session-4-evaluer', async (page) => {
    // 4.1 The published teaching card A; the draft B, seen from the reviewer's browser.
    await signIn(page, ROLE.reviewer);
    await page.goto('/models/workshop-cxr-model-b');
    await expect(page.getByText('Brouillon', { exact: true }).first()).toBeVisible();
    await pause(page, 2_000);
    await signIn(page, ROLE.pairA);
    await page.goto('/models');
    await page.locator('a[href="/models/workshop-cxr-model-a"]').first().click();
    await expect(page.getByText(/Niveau de risque/).first()).toBeVisible();
    await pause(page, 2_000);

    // 4.2 Each pair files its own card; model A pairs submit it for review.
    await declareModel(page, 'atelier-1-modele-a', {
      purpose: 'triage',
      pathway: 'Triage avant le clinicien',
      settings: ['Hospitalisation'],
    });
    await toReviewAndSave(page, 'atelier-1-modele-a');
    await page.getByRole('button', { name: 'Soumettre pour relecture' }).click();
    await expect(page.getByText('Soumise pour relecture', { exact: true })).toBeVisible();
    await pause(page);

    await declareModel(pairB, 'atelier-2-modele-b', {
      purpose: 'triage',
      pathway: 'Triage avant le clinicien',
      settings: ['Hospitalisation'],
    });
    await toReviewAndSave(pairB, 'atelier-2-modele-b');

    // 4.3 The template, then the format check refuses model-c.csv.
    await page.goto(`/evaluation/${TASK}`);
    await pause(page, 1_500);
    await page.getByRole('link', { name: 'Soumettre des prédictions' }).first().click();
    await page.waitForURL(new RegExp(`/evaluation/${TASK}/submit$`));
    const [template] = await Promise.all([
      page.waitForEvent('download', { timeout: 30_000 }),
      page.getByRole('link', { name: 'Télécharger le fichier à remplir', exact: true }).click(),
    ]);
    await keep(template);
    await page.getByLabel('Nom de la méthode').fill('Modèle A, binôme 1');
    await page.getByLabel('Fichier de prédictions').setInputFiles(teachingFile('model-c.csv'));
    await page.getByRole('button', { name: 'Vérifier le format' }).click();
    await expect(page.getByRole('heading', { name: /problèmes? à corriger/ })).toBeVisible();
    await pause(page, 3_000);

    // 4.4 model-a.csv: valid, linked to the pair's card, submitted.
    results.a = await submitPredictions(
      page,
      teachingFile('model-a.csv'),
      'Modèle A, binôme 1',
      'atelier-1-modele-a',
    );
    results.b = await submitPredictions(
      pairB,
      teachingFile('model-b.csv'),
      'Modèle B, binôme 2',
      'atelier-2-modele-b',
    );

    // 4.5 The result: per class, then by subgroup.
    await untilScored(page);
    await pause(page, 1_500);
    await page.getByRole('heading', { name: 'Résultats par sous-groupe' }).scrollIntoViewIfNeeded();
    await pause(page, 2_500);

    // 4.6 A and B side by side, then the task page with every result.
    await page.goto(results.b);
    await untilScored(page);
    // The subgroup labels follow the interface language (#880).
    const over60 = page.getByRole('row', { name: /^60 ans et plus/ }).first();
    await over60.scrollIntoViewIfNeeded();
    await expect(over60).toBeVisible();
    await pause(page, 3_000);
    await page.goto(`/evaluation/${TASK}`);
    await pause(page, 2_500);
  });
  await pairB.context().close();
});

test('session 4b: read the evidence', async ({ browser }) => {
  await recordSession(browser, 'session-4b-lire-les-preuves', async (page) => {
    // 4.7 The evidence summaries: provisional; B's gaps.
    await signIn(page, ROLE.pairA);
    await page.goto(results.a);
    await page.getByRole('link', { name: 'Synthèse des preuves' }).first().click();
    await expect(page.getByText('Résultat provisoire').first()).toBeVisible();
    await pause(page, 2_500);

    // 4.8 The method reviewer opens the review and approves the version.
    await signIn(page, ROLE.reviewer);
    await page.getByRole('link', { name: 'Revues' }).first().click();
    await page
      .getByRole('link', { name: /^Relire la version 1\.0\.0 de OCI predictions scoring/ })
      .click();
    await page.waitForURL(new RegExp(`/evaluation/routes/${METHOD}`));
    const block = page.getByRole('region', { name: /^Version 1\.0\.0/ }).first();
    await block.getByRole('radio', { name: /^Ouvrir la revue/ }).check();
    await block.getByRole('button', { name: 'Continuer' }).click();
    await page.getByRole('button', { name: 'Ouvrir la revue de la version 1.0.0' }).click();
    await pause(page, 1_500);
    await block.getByRole('radio', { name: /^Approuver/ }).check();
    await block
      .getByLabel(/^Justification/)
      .fill(
        'Les trois déclarations sont complètes et cohérentes avec la méthode de référence ; approuvée pour l’atelier.',
      );
    await block.getByRole('button', { name: 'Continuer' }).click();
    await pause(page, 1_500);
    await page.getByRole('button', { name: 'Approuver la version 1.0.0' }).click();
    await expect(page.getByText(/est désormais approuvée/).first()).toBeVisible();
    await pause(page, 2_000);

    // 4.10 The reviewer publishes the pair's card A.
    await page.goto('/models/atelier-1-modele-a');
    await page.getByRole('button', { name: 'Publier', exact: true }).click();
    await expect(page.getByText('Publiée', { exact: true }).first()).toBeVisible();
    await pause(page, 1_500);

    // 4.9 The pair reloads: published, nothing submitted again.
    await signIn(page, ROLE.pairA);
    await page.goto(results.a);
    await expect(page.getByText('publié', { exact: true }).first()).toBeVisible();
    await page.getByRole('link', { name: 'Synthèse des preuves' }).first().click();
    await expect(page.getByText('Résultat publié').first()).toBeVisible();
    await pause(page, 2_500);
    await page
      .getByRole('button', { name: 'Imprimer ou enregistrer en PDF' })
      .scrollIntoViewIfNeeded();
    await pause(page, 1_500);

    // 4.11 The read-only role reads the audit trail and verifies the chain.
    await signIn(page, ROLE.authority);
    await page.getByRole('link', { name: 'Piste d’audit' }).first().click();
    await page.getByRole('textbox', { name: 'Événement' }).fill('evaluation');
    await page.getByRole('button', { name: 'Appliquer les filtres' }).click();
    await pause(page, 2_500);
    await page.getByRole('textbox', { name: 'Événement' }).fill('annotation.campaign.exported');
    await page.getByRole('button', { name: 'Appliquer les filtres' }).click();
    await pause(page, 2_000);
    await page.getByRole('button', { name: 'Vérifier la chaîne' }).click();
    await expect(page.getByText(/^Intacte\s:\s\d+ événements? vérifiés?/)).toBeVisible();
    await pause(page, 2_500);

    // B's summary, as the read-only role sees it: what the evidence does not show.
    await page.goto(results.b);
    await page.getByRole('link', { name: 'Synthèse des preuves' }).first().click();
    await page
      .getByText(/Ce que ces preuves ne montrent pas/)
      .first()
      .scrollIntoViewIfNeeded();
    await pause(page, 3_000);
  });

  // 4.12 The two summaries as PDFs, Friday's fallback, next to the videos.
  const reader = await offCamera(browser, ROLE.authority);
  for (const [model, result] of Object.entries(results)) {
    await reader.goto(result);
    await reader.getByRole('link', { name: 'Synthèse des preuves' }).first().click();
    await expect(
      reader.getByRole('button', { name: 'Imprimer ou enregistrer en PDF' }),
    ).toBeVisible();
    await reader.pdf({ path: join(OUT, `session-4b-synthese-modele-${model}.pdf`), format: 'A4' });
  }
  await reader.context().close();
});
