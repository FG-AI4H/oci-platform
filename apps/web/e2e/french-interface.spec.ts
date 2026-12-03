import { expect, test, type Page } from '@playwright/test';
import { DUO_REGISTRY } from '@oci/croissant';

/**
 * The workshop path in French (#654). A browser set to French walks the
 * pages translated in this slice and must find no English left on them:
 * header, footer and home; sign-in; dashboard; catalogue list, dataset
 * page and the publish wizard; model pages; settings; the evaluation task
 * list, task page, submit page, a submission's result, the comparison by
 * subgroup and the evaluation methods; the access-request form and the
 * participant's list of requests; the annotation campaign list, a
 * campaign's instructions and its calibration flags; the audit trail as
 * a regulator reads it; the administration home, the users and one
 * user's groups, the platform settings and the held DICOM images.
 *
 * "English left" means an English word from the list below, in the
 * visible text or in an `aria-label`, `title`, `placeholder` or `alt`.
 * Not counted, by design:
 *
 *   - content that comes from the API: dataset and model names,
 *     descriptions, keywords, manifest values and keys (every string in
 *     the API responses behind the page is removed before the check);
 *   - code: anything inside `<code>`, `<pre>`, `<kbd>`, `<samp>` or an
 *     element marked `translate="no"`;
 *   - the proper names and fixed vocabularies in `EXCEPTIONS`, among
 *     them the DUO ontology's own English labels, which come from
 *     `@oci/croissant` and are shown as published by the ontology.
 *
 * Pre-conditions: the API and the web app running locally as for the
 * rest of the suite, with the demo seed (it needs one public dataset,
 * one published model card, the gated `oci-demo-chest-xr` dataset,
 * an evaluation method and the `demo-rsna-classification` campaign). The
 * evaluation test creates its own `e2e-eval-*` task, which `global-setup`
 * removes; with PW_NO_RESET=1 it stays. The annotation test creates an
 * `e2e-fr-campaign-*` draft campaign. The administration test reads the
 * API's dev stub of the user directory (`alice`, `bob`, `cm`, `eve`, as
 * `admin-users.spec.ts` does) and changes nothing.
 */

const API = process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:3000';

test.use({ locale: 'fr-FR' });

/** Words that are English and not French. Matched as whole words, any case. */
const ENGLISH_WORDS = [
  'the',
  'and',
  'with',
  'your',
  'you',
  'this',
  'that',
  'from',
  'for',
  'are',
  'is',
  'has',
  'have',
  'will',
  'not',
  'sign in',
  'sign out',
  'settings',
  'dashboard',
  'catalog',
  'search',
  'browse',
  'download',
  'upload',
  'files',
  'view',
  'open',
  'close',
  'required',
  'optional',
  'loading',
  'submit',
  'save',
  'back',
  'next',
  'previous',
  'show',
  'hide',
  'more',
  'request',
  'access',
  'dataset',
  'datasets',
  'models',
  'published',
  'draft',
  'create',
  'license',
  'none',
  'step',
];

/** Proper names and fixed vocabularies allowed in English. */
const EXCEPTIONS = [
  'Open Code Infrastructure',
  'OCI Platform',
  'Model Facts',
  'BIOCroissant',
  'BioCroissant',
  'Croissant',
  'GitHub',
  'Cognito',
  'NextAuth',
  'aws-jwt-verify',
  'Safe Harbor',
  // File names inside the bulk ZIP.
  'LICENSE.txt',
  'CITATION.txt',
  ...DUO_REGISTRY.flatMap((term) => [term.label, term.summary, term.code]),
];

const WORD_PATTERN = new RegExp(
  `(?<![\\p{L}\\p{N}_-])(${ENGLISH_WORDS.map((w) => w.replace(/ /g, '\\s+')).join('|')})(?![\\p{L}\\p{N}_-])`,
  'giu',
);

/** Every string value and key in an API response. */
function stringsIn(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (typeof value === 'string') {
    if (value.trim().length >= 3) out.add(value.trim());
  } else if (Array.isArray(value)) {
    for (const item of value) stringsIn(item, out);
  } else if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (key.length >= 3) out.add(key);
      stringsIn(item, out);
    }
  }
  return out;
}

async function apiStrings(
  page: Page,
  paths: string[],
  headers?: Record<string, string>,
): Promise<Set<string>> {
  const out = new Set<string>();
  for (const path of paths) {
    const res = await page.request.get(`${API}${path}`, headers ? { headers } : undefined);
    if (res.ok()) stringsIn(await res.json(), out);
  }
  return out;
}

/**
 * The page's text and labelling attributes, code left out. Text that is
 * in the page but not on screen (screen-reader-only text, a closed
 * menu, the document title) counts too: it is read out.
 */
async function pageText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const root = document.body.cloneNode(true) as HTMLElement;
    root
      .querySelectorAll(
        'code, pre, kbd, samp, script, style, noscript, template, [translate="no"], [aria-hidden="true"]',
      )
      .forEach((el) => el.remove());
    const attributes: string[] = [];
    root.querySelectorAll('[aria-label], [title], [placeholder], [alt]').forEach((el) => {
      for (const name of ['aria-label', 'title', 'placeholder', 'alt']) {
        const value = el.getAttribute(name);
        if (value) attributes.push(value);
      }
    });
    // Block boundaries become spaces, so words of adjacent elements do not merge.
    root.querySelectorAll('*').forEach((el) => el.append(' '));
    return `${document.title}\n${root.textContent ?? ''}\n${attributes.join('\n')}`;
  });
}

/** English words left on the page, each with a little context. */
async function englishLeft(page: Page, content: Set<string> = new Set()): Promise<string[]> {
  let text = await pageText(page);
  const removable = [...EXCEPTIONS, ...content].sort((a, b) => b.length - a.length);
  for (const s of removable) text = text.split(s).join(' ');
  const hits: string[] = [];
  for (const match of text.matchAll(WORD_PATTERN)) {
    const at = match.index;
    hits.push(text.slice(Math.max(0, at - 40), at + 40).replace(/\s+/g, ' '));
  }
  return hits;
}

async function expectFrench(page: Page, content?: Set<string>) {
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  expect(await englishLeft(page, content), `English left on ${page.url()}`).toEqual([]);
}

async function signInAsFrenchHost(page: Page, user: string) {
  await page.goto('/signin?callbackUrl=%2Fdashboard');
  await page.getByLabel('Utilisateur').fill(user);
  await page.getByLabel('Rôles').fill('host');
  await page.getByRole('button', { name: /se connecter.*développement local/i }).click();
  await page.waitForURL(/\/dashboard/);
}

test.describe('French interface — workshop path (#654)', () => {
  test('signed-out pages: home, sign-in, catalogue, dataset, models', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      'pour une IA en santé digne de confiance',
    );
    await expectFrench(page, await apiStrings(page, ['/v2/catalog/datasets?limit=1']));

    await page.goto('/signin');
    await expect(page.getByRole('heading', { name: 'Connexion' })).toBeVisible();
    await expectFrench(page);

    const list = await apiStrings(page, ['/v2/catalog/datasets?limit=24']);
    await page.goto('/catalog');
    await expectFrench(page, list);

    const res = await page.request.get(`${API}/v2/catalog/datasets?limit=1`);
    const { items } = (await res.json()) as { items: { slug: string }[] };
    const slug = items[0]?.slug;
    expect(slug, 'the demo seed has a public dataset').toBeTruthy();
    await page.goto(`/catalog/${slug}`);
    await expectFrench(
      page,
      await apiStrings(page, [
        `/v2/catalog/datasets/${slug}`,
        `/v2/catalog/datasets/${slug}/dicom/series`,
      ]),
    );

    const models = await page.request.get(`${API}/v2/prediction/model-cards`);
    const modelList = (await models.json()) as { items: { slug: string }[] };
    await page.goto('/models');
    await expectFrench(page, stringsIn(modelList));

    const modelSlug = modelList.items[0]?.slug;
    expect(modelSlug, 'the demo seed has a published model card').toBeTruthy();
    await page.goto(`/models/${modelSlug}`);
    await expectFrench(
      page,
      await apiStrings(page, [
        `/v2/prediction/model-cards/${modelSlug}`,
        `/v2/prediction/model-cards/${modelSlug}/model-facts`,
      ]),
    );
  });

  test('signed-in pages: dashboard, settings, new dataset and every wizard step', async ({
    page,
  }) => {
    await signInAsFrenchHost(page, `fr-host-${Date.now()}`);
    await expectFrench(page);

    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Paramètres' })).toBeVisible();
    await expectFrench(page);

    const slug = `e2e-fr-${Date.now()}`;
    await page.goto('/catalog/new');
    await expectFrench(page);
    await page.getByLabel(/^Slug/).fill(slug);
    await page.getByLabel(/^Nom/).fill('Jeu de données de test');
    await page.getByRole('button', { name: /créer le brouillon/i }).click();
    await page.waitForURL(new RegExp(`/catalog/${slug}/publish$`));
    const draft = await apiStrings(page, [`/v2/catalog/datasets/${slug}`]);
    await expectFrench(page, draft);

    // Through the wizard, filling what each step requires to move on
    // (the same as manifest-wizard.spec.ts does in English).
    await page.getByLabel(/^Nom du jeu de données/).fill('Jeu de données de test');
    await page
      .getByLabel(/^Description/)
      .fill('Jeu de données créé par le test de l’interface en français.');
    await page.getByLabel(/^Page d’accueil/).fill('https://example.org/');
    await page.getByRole('button', { name: /^Suivant\s*:/ }).click();
    await expectFrench(page, draft);
    await page.locator('#wiz-creator-0-name').fill('Autrice de test');
    for (let step = 1; step < 6; step += 1) {
      await page.getByRole('button', { name: /^Suivant\s*:/ }).click();
      await expectFrench(page, draft);
    }
  });

  test('evaluation: task list, task page, submit page, a result, the comparison and the methods', async ({
    page,
    request,
  }) => {
    // A binary-finding task with subgroups and two scored results, made
    // through the API as the evaluation specs do. Its own wording (name,
    // positive class, subgroup labels) is French, as a French host's would be.
    const stamp = Date.now();
    const slug = `e2e-eval-fr-${stamp}`;
    const ids = Array.from({ length: 40 }, (_, i) => `img${String(i).padStart(2, '0')}`);
    const truth = Object.fromEntries(ids.map((id, i) => [id, i % 2]));
    const created = await request.post(`${API}/v2/evaluation/tasks`, {
      headers: { Authorization: 'Bearer dev:e2e-eval-host:host' },
      data: {
        slug,
        name: 'Pneumothorax sur radiographie thoracique',
        datasetSlug: 'e2e-eval-dataset',
        taskKind: 'BINARY_DIAGNOSTIC',
        numClasses: 2,
        referableThreshold: 1,
        positiveClassName: 'Pneumothorax présent',
        groundTruth: truth,
        subgroups: {
          fields: [
            {
              key: 'sexe',
              label: 'Sexe',
              values: [
                { value: 'F', label: 'Femmes' },
                { value: 'M', label: 'Hommes' },
              ],
            },
          ],
          values: Object.fromEntries(ids.map((id, i) => [id, { sexe: i < 20 ? 'F' : 'M' }])),
        },
      },
    });
    expect(created.ok(), `create task: ${created.status()}`).toBe(true);
    const submit = async (methodName: string, wrong: number[]) => {
      const res = await request.post(`${API}/v2/evaluation/tasks/${slug}/submissions`, {
        headers: { Authorization: `Bearer dev:e2e-fr-participant-${stamp}:researcher` },
        data: {
          methodName,
          predictions: ids.map((id, i) => ({
            imageId: id,
            grade: wrong.includes(i) ? 1 - (i % 2) : i % 2,
            score: wrong.includes(i) ? 0.4 : i % 2 ? 0.9 : 0.1,
          })),
        },
      });
      expect(res.ok(), `submit ${methodName}: ${res.status()}`).toBe(true);
      return ((await res.json()) as { id: string }).id;
    };
    const first = await submit('Lecture A', [1, 4, 25]);
    const second = await submit('Lecture B', [3, 21, 22, 30, 33]);

    const taskStrings = await apiStrings(page, [
      '/v2/evaluation/tasks',
      `/v2/evaluation/tasks/${slug}`,
    ]);

    await page.goto('/evaluation');
    await expect(page.getByRole('heading', { level: 1, name: 'Tâches' })).toBeVisible();
    await expectFrench(page, taskStrings);

    await page.goto(`/evaluation/${slug}`);
    await expect(page.getByRole('heading', { name: 'À propos de cette tâche' })).toBeVisible();
    await expect(page.getByText('Diagnostic binaire').first()).toBeVisible();
    await expectFrench(page, taskStrings);

    await page.goto(`/evaluation/${slug}/submit`);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Soumettre des prédictions' }),
    ).toBeVisible();
    await expectFrench(page, taskStrings);

    const result = await apiStrings(page, [`/v2/evaluation/tasks/${slug}/submissions/${first}`]);
    await page.goto(`/evaluation/${slug}/submissions/${first}`);
    await expect(page.getByRole('heading', { level: 2, name: 'Métriques' })).toBeVisible();
    // The diagnostic measures as French clinicians name them, with French numbers.
    for (const label of [
      'Sensibilité',
      'Spécificité',
      'Valeur prédictive positive (VPP)',
      'Valeur prédictive négative (VPN)',
      'Aire sous la courbe ROC (ASC)',
    ]) {
      await expect(
        page.locator('dt', { hasText: new RegExp(`^${label.replace(/[()]/g, '\\$&')}$`) }),
      ).toBeVisible();
    }
    await expect(page.getByText(/IC 95\s%\s:\s[\d,]+\s%\sà\s[\d,]+\s%/).first()).toBeVisible();
    await expect(
      page.getByRole('heading', { level: 2, name: 'Résultats par sous-groupe' }),
    ).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Effectifs' })).toBeVisible();
    await expectFrench(page, new Set([...taskStrings, ...result]));

    await page.goto(`/evaluation/${slug}/compare?a=${first}&b=${second}`);
    await expect(page.getByText('Comparaison par sous-groupe')).toBeVisible();
    await expectFrench(
      page,
      new Set([
        ...result,
        ...(await apiStrings(page, [`/v2/evaluation/tasks/${slug}/submissions/${second}`])),
      ]),
    );

    // The evaluation methods: the list and the first method's page. Method
    // declarations (threat model, envelope) are the provider's own text.
    const routes = await page.request.get(`${API}/v2/evaluation/routes`);
    const routeList = (await routes.json()) as { slug: string }[];
    await page.goto('/evaluation/routes');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Méthodes d’évaluation' }),
    ).toBeVisible();
    await expectFrench(page, stringsIn(routeList));
    const routeSlug = routeList[0]?.slug;
    if (routeSlug) {
      await page.goto(`/evaluation/routes/${routeSlug}`);
      await expectFrench(page, await apiStrings(page, [`/v2/evaluation/routes/${routeSlug}`]));
    }
  });

  test('access request: the form and the participant’s own list', async ({ page }) => {
    await page.goto('/signin?callbackUrl=%2Fdashboard');
    await page.getByLabel('Utilisateur').fill(`fr-requester-${Date.now()}`);
    await page.getByLabel('Rôles').fill('participant');
    await page.getByRole('button', { name: /se connecter.*développement local/i }).click();
    await page.waitForURL(/\/dashboard/);

    // The seed's gated demo dataset, reached from its page as a participant would.
    const slug = 'oci-demo-chest-xr';
    const dataset = await apiStrings(page, [`/v2/catalog/datasets/${slug}`]);
    await page.goto(`/catalog/${slug}`);
    await page.getByRole('link', { name: 'Demander l’accès' }).click();
    await expect(page).toHaveURL(new RegExp(`/catalog/${slug}/request-access$`));
    await expect(page.getByRole('heading', { level: 1, name: 'Demander l’accès' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Envoyer la demande' })).toBeVisible();
    await expectFrench(page, dataset);

    await page.goto('/dashboard/access-requests');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Mes demandes d’accès' }),
    ).toBeVisible();
    await expectFrench(page);
  });

  test('annotation: the campaign list, a campaign’s instructions and its calibration flags', async ({
    page,
    request,
  }) => {
    // A draft campaign of this run, made through the API from the demo
    // seed's campaign as `campaign-agreement.spec.ts` does. Its name is
    // French, as a French manager's would be.
    const user = `fr-manager-${Date.now()}`;
    const manager = { Authorization: `Bearer dev:${user}:campaign-manager` };
    const slug = `e2e-fr-campaign-${Date.now()}`;
    const demoRes = await request.get(`${API}/v2/annotation/campaigns/demo-rsna-classification`, {
      headers: manager,
    });
    expect(demoRes.ok(), `demo campaign: ${demoRes.status()}`).toBe(true);
    const demo = (await demoRes.json()) as { datasetId: string; toolIntegration: { id: string } };
    const created = await request.post(`${API}/v2/annotation/campaigns`, {
      headers: manager,
      data: {
        slug,
        name: `Lecture thoracique ${slug}`,
        datasetId: demo.datasetId,
        toolIntegrationId: demo.toolIntegration.id,
        taskKind: 'CLASSIFICATION',
        outputLicense: 'CC-BY-NC-4.0',
        workflowConfig: {
          nAnnotators: 3,
          classificationLabels: {
            labels: [
              { value: 'normal', display: 'Normal' },
              { value: 'abnormal', display: 'Anormal' },
            ],
            cannotAssess: true,
            allowComment: false,
          },
        },
      },
    });
    expect(created.ok(), `create campaign: ${created.status()}`).toBe(true);

    await page.goto('/signin?callbackUrl=%2Fdashboard');
    await page.getByLabel('Utilisateur').fill(user);
    await page.getByLabel('Rôles').fill('campaign-manager');
    await page.getByRole('button', { name: /se connecter.*développement local/i }).click();
    await page.waitForURL(/\/dashboard/);

    await page.goto('/annotation/campaigns');
    await expect(page.getByRole('heading', { level: 1, name: 'Campagnes' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Nouvelle campagne' })).toBeVisible();
    await expectFrench(page, await apiStrings(page, ['/v2/annotation/campaigns'], manager));

    const campaign = await apiStrings(page, [`/v2/annotation/campaigns/${slug}`], manager);
    await page.goto(`/annotation/campaigns/${slug}/instructions`);
    await expect(page.getByRole('heading', { level: 1, name: 'Consignes' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Publier les consignes' })).toBeVisible();
    await expectFrench(page, campaign);

    // Publishing shows the version card and the history in French.
    await page
      .getByLabel('Consignes (Markdown)')
      .fill('# Lecture\n\nLisez chaque image en entier.');
    await page.getByRole('button', { name: 'Publier', exact: true }).click();
    await expect(page.getByRole('heading', { name: /^Version \S+ publiée$/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Historique des versions' })).toBeVisible();
    await expectFrench(page, campaign);

    await page.goto(`/annotation/campaigns/${slug}/calibration`);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Alertes de calibration' }),
    ).toBeVisible();
    await expect(
      page.getByText('Aucune alerte de calibration active pour cette campagne.'),
    ).toBeVisible();
    await expectFrench(page, campaign);
  });

  test('audit trail: a regulator filters, verifies the chain and reads it in French', async ({
    page,
  }) => {
    await page.goto('/signin?callbackUrl=%2Fdashboard');
    await page.getByLabel('Utilisateur').fill(`fr-regulator-${Date.now()}`);
    await page.getByLabel('Rôles').fill('regulator');
    await page.getByRole('button', { name: /se connecter.*développement local/i }).click();
    await page.waitForURL(/\/dashboard/);
    await page.goto('/admin/audit');

    await expect(page.getByRole('heading', { level: 1, name: 'Piste d’audit' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Appliquer les filtres' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Télécharger le CSV' })).toBeVisible();

    // Object types, ids, pseudonyms and pseudonymised field names come from the API.
    const regulator = { Authorization: 'Bearer dev:fr-regulator-api:regulator' };
    const events = await apiStrings(page, ['/v2/audit/events?order=desc&limit=50'], regulator);
    await page.getByRole('button', { name: 'Vérifier la chaîne' }).click();
    await expect(page.getByText(/^Intacte\s:\s\d+ événements? vérifiés?/)).toBeVisible();
    await expectFrench(page, events);
  });

  test('administration: the home page, users and groups, settings and held images', async ({
    page,
  }) => {
    const user = `fr-admin-${Date.now()}`;
    const admin = { Authorization: `Bearer dev:${user}:admin` };
    await page.goto('/signin?callbackUrl=%2Fdashboard');
    await page.getByLabel('Utilisateur').fill(user);
    await page.getByLabel('Rôles').fill('admin');
    await page.getByRole('button', { name: /se connecter.*développement local/i }).click();
    await page.waitForURL(/\/dashboard/);

    await page.goto('/admin');
    await expect(page.getByRole('heading', { level: 1, name: 'Administration' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Utilisateurs et groupes/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Images retenues/ })).toBeVisible();
    await expectFrench(page);

    // Usernames, addresses and group names come from the API.
    await page.goto('/admin/users');
    await expect(page.getByRole('heading', { level: 1, name: 'Utilisateurs' })).toBeVisible();
    await expect(page.getByLabel('Rechercher des utilisateurs')).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Nom d’utilisateur' })).toBeVisible();
    await expectFrench(page, await apiStrings(page, ['/v2/admin/users?limit=50'], admin));

    // Group names are identifiers and stay as they are, each with a French description.
    await page.goto('/admin/users/eve');
    await expect(page.getByRole('heading', { name: 'Appartenance aux groupes' })).toBeVisible();
    await expect(
      page.getByRole('checkbox', { name: 'Attribuer ou retirer campaign-manager' }),
    ).toBeVisible();
    await expect(page.getByText(/^Responsable de campagne\s:\speut créer/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Appliquer' }).first()).toBeVisible();
    await expectFrench(page, await apiStrings(page, ['/v2/admin/users/eve'], admin));

    // The banner's own message, if one is set, comes from the API.
    await page.goto('/admin/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Paramètres' })).toBeVisible();
    await expect(
      page.getByRole('checkbox', { name: 'Afficher le bandeau de maintenance sur tout le site' }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Enregistrer les paramètres' })).toBeVisible();
    await expectFrench(page, await apiStrings(page, ['/v2/admin/settings'], admin));

    // Dataset names come from the API; the queue may be empty.
    await page.goto('/admin/dicom');
    await expect(page.getByRole('heading', { level: 1, name: 'Images retenues' })).toBeVisible();
    await expectFrench(page, await apiStrings(page, ['/v2/storage/dicom/held'], admin));

    // One dataset's findings, when the queue has one (`dicom-review.spec.ts`
    // leaves some): the values and the reasons recorded come from the API,
    // the names of the attributes and everything around them do not.
    const held = await page.request.get(`${API}/v2/storage/dicom/held`, { headers: admin });
    const first = ((await held.json()) as { datasets: { slug: string }[] }).datasets.at(0);
    if (first) {
      const findings = await apiStrings(
        page,
        [`/v2/storage/datasets/${first.slug}/dicom/findings`],
        admin,
      );
      await page.goto(`/admin/dicom/${first.slug}`);
      await expect(page.getByRole('heading', { name: 'Constats à décider' })).toBeVisible();
      await expectFrench(page, findings);
    }
  });

  test('the header switch changes the language at once, on the same page', async ({ browser }) => {
    const context = await browser.newContext({ locale: 'en-GB' });
    const page = await context.newPage();
    await page.goto('/catalog');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.getByRole('button', { name: /FR Français/ }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    await expect(page).toHaveURL(/\/catalog$/);
    await expect(page.getByRole('button', { name: /FR Français/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // The cookie keeps it on the next visit.
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    await page.getByRole('button', { name: /EN English/ }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await context.close();
  });

  test('the preference in settings switches the language at once and wins over the browser', async ({
    browser,
  }) => {
    const context = await browser.newContext({ locale: 'en-GB' });
    const page = await context.newPage();
    await page.goto('/signin?callbackUrl=%2Fsettings');
    await page.getByLabel('User').fill(`fr-pref-${Date.now()}`);
    await page.getByLabel('Roles').fill('participant');
    await page.getByRole('button', { name: /sign in.*local dev/i }).click();
    await page.waitForURL(/\/settings/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    await page.getByRole('combobox', { name: 'Language' }).selectOption('fr');
    await page.getByRole('button', { name: /save preferences/i }).click();
    await expect(page).toHaveURL(/\/settings\?saved=1/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    await expect(page.getByRole('status')).toContainText('Préférences enregistrées.');

    // Back to following the browser (English here); leaves the row clean.
    await page.getByRole('combobox', { name: 'Langue' }).selectOption('');
    await page.getByRole('button', { name: /enregistrer les préférences/i }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await context.close();
  });
});
