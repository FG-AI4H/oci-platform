import { type ExecutionContext, UnauthorizedException, VersioningType } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CognitoJwtGuard } from '../../auth/cognito-jwt.guard.js';
import { OptionalCognitoJwtGuard } from '../../auth/optional-cognito-jwt.guard.js';
import { cognitoSubAsUuid } from '../../auth/cognito-sub.js';
import { AUDIT_EMITTER } from '../audit/audit.module.js';
import { CatalogService } from '../catalog/catalog.service.js';
import { IntendedUseService } from '../intended-use/intended-use.service.js';
import { PredictionController, PredictionDatasetsController } from './prediction.controller.js';
import { PredictionRepository } from './prediction.repository.js';
import { PredictionService } from './prediction.service.js';
import { ArtefactSigningKeyService } from '../artefact-signing/artefact-signing-key.service.js';
import { ModelCardEvidenceService } from '../evaluation/model-card-evidence.service.js';

/**
 * Who may read a model card and move it through its lifecycle. Real controller
 * and service over the HTTP layer; only Cognito verification and the
 * repository are stubbed. `x-test-user` / `x-test-groups` stand in for a
 * verified token.
 */
const stubJwt = {
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<{
      headers: Record<string, string | undefined>;
      user?: unknown;
    }>();
    const sub = req.headers['x-test-user'];
    if (!sub) throw new UnauthorizedException();
    req.user = { sub, 'cognito:groups': (req.headers['x-test-groups'] ?? '').split(',') };
    return true;
  },
};

/** The public reads (#591): no `x-test-user` means an anonymous caller, not a 401. */
const stubOptionalJwt = {
  canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<{ headers: Record<string, string | undefined> }>();
    return req.headers['x-test-user'] ? stubJwt.canActivate(ctx) : true;
  },
};

const SUBMITTER = { 'x-test-user': 'submitter', 'x-test-groups': 'participant' };
const SUBMITTER_REVIEWER = { 'x-test-user': 'submitter', 'x-test-groups': 'evaluation-reviewer' };
const SUBMITTER_ADMIN = { 'x-test-user': 'submitter', 'x-test-groups': 'admin' };
const STRANGER = { 'x-test-user': 'stranger', 'x-test-groups': 'participant,host' };
const REVIEWER = { 'x-test-user': 'reviewer-1', 'x-test-groups': 'evaluation-reviewer' };
const ADMIN = { 'x-test-user': 'admin-1', 'x-test-groups': 'admin' };

const NOW = new Date('2026-10-26T00:00:00.000Z');

function cardRow(status: string) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'acme-triage-v1',
    submitterUserId: cognitoSubAsUuid('submitter'),
    intendedUse: {
      v: 1,
      medicalPurpose: 'triage',
      foreseeableMisuse: 'Used outside the validated adult population.',
      contraindications: '',
      riskTier: 'III',
    },
    modelClass: 'lmm',
    architectureSummary: 'Transformer decoder.',
    trainingDataLineage: {},
    parentModelCardId: null,
    versionMajorMinorPatch: '1.0.0',
    changeJustification: null,
    materialChange: false,
    trainingDataJurisdictions: ['CH'],
    datasetRefs: [],
    generativeAi: true,
    lmmSpecificLimitations: null,
    status,
    modelDeveloper: 'Acme Health AI GmbH',
    developerContact: 'regulatory@acme.example',
    clinicalSummary: null,
    regulatoryApproval: null,
    knownBiasesOrEthicalConsiderations: null,
    biasMitigationApproaches: null,
    ongoingMaintenance: null,
    securityPosture: null,
    // What its Sandbox model package needs (#586), so a reviewer may publish it.
    artefactRef: 'https://models.example/acme-triage/1.0.0',
    imageDigest: null,
    licence: 'Apache-2.0',
    ioSchema: null,
    runtime: null,
    sbomRef: null,
    publishedAt: status === 'PUBLISHED' || status === 'WITHDRAWN' ? NOW : null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

const repo = {
  findBySlug: vi.fn(),
  moveStatus: vi.fn(),
  latestPackage: vi.fn(),
  update: vi.fn(),
  listBySubmitter: vi.fn(),
  findPublishedByDatasetSlug: vi.fn(),
};
const audit = { emitSync: vi.fn() };
// No linked results (#587): this spec is about who may read what.
const evidence = {
  performanceFor: vi.fn(async () => ({ entries: [], retracted: 0, notEstimable: 0 })),
  packageEvidenceFor: vi.fn(async () => ({
    results: [],
    ranContainer: false,
    containerImageDigests: [],
  })),
  taskExists: vi.fn(async () => true),
};
const intendedUse = { validate: vi.fn((ius: unknown) => ius) };
// The datasets the caller may see (#820): none, unless a test says otherwise.
const catalog = { referenceFacts: vi.fn() };

describe('/v2/prediction/model-cards authorization', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({
      controllers: [PredictionController, PredictionDatasetsController],
      providers: [
        PredictionService,
        ArtefactSigningKeyService,
        { provide: PredictionRepository, useValue: repo },
        { provide: IntendedUseService, useValue: intendedUse },
        { provide: AUDIT_EMITTER, useValue: audit },
        { provide: ModelCardEvidenceService, useValue: evidence },
        { provide: CatalogService, useValue: catalog },
      ],
    })
      .overrideGuard(CognitoJwtGuard)
      .useValue(stubJwt)
      .overrideGuard(OptionalCognitoJwtGuard)
      .useValue(stubOptionalJwt)
      .compile();
    app = mod.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '2' });
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    // The repository's transaction: the move, then its events.
    repo.moveStatus.mockImplementation(
      async (args: {
        to: string;
        record: (tx: unknown, card: unknown, issued: unknown) => Promise<void>;
      }) => {
        const card = cardRow(args.to);
        await args.record('tx', card, null);
        return card;
      },
    );
    repo.latestPackage.mockResolvedValue(null);
    repo.update.mockImplementation(async () => cardRow('DRAFT'));
    intendedUse.validate.mockImplementation((ius: unknown) => ius);
    audit.emitSync.mockResolvedValue({});
    catalog.referenceFacts.mockResolvedValue(new Map());
  });

  const get = (path: string, headers: Record<string, string>) =>
    app.inject({ method: 'GET', url: `/v2/prediction/model-cards/acme-triage-v1${path}`, headers });

  const move = (status: string, headers: Record<string, string>) =>
    app.inject({
      method: 'POST',
      url: '/v2/prediction/model-cards/acme-triage-v1/status',
      headers,
      payload: { status },
    });

  describe('reads', () => {
    const paths = ['', '/model-facts', '/model-facts.md'];

    it.each(paths)('GET %s on a PUBLISHED card is open to anyone signed in', async (path) => {
      repo.findBySlug.mockResolvedValue(cardRow('PUBLISHED'));

      expect((await get(path, STRANGER)).statusCode).toBe(200);
    });

    it('a WITHDRAWN card stays readable by anyone signed in, marked as withdrawn', async () => {
      repo.findBySlug.mockResolvedValue(cardRow('WITHDRAWN'));

      const card = await get('', STRANGER);
      expect(card.statusCode).toBe(200);
      expect(card.json()).toMatchObject({ slug: 'acme-triage-v1', status: 'WITHDRAWN' });

      const label = await get('/model-facts', STRANGER);
      expect(label.statusCode).toBe(200);
      expect(label.json()).toMatchObject({ summary: { status: 'WITHDRAWN' } });

      const md = await get('/model-facts.md', STRANGER);
      expect(md.statusCode).toBe(200);
      expect(md.body).toContain('**Status** WITHDRAWN');
    });

    it.each(paths)('GET %s on a PUBLISHED card is open without a token (#591)', async (path) => {
      repo.findBySlug.mockResolvedValue(cardRow('PUBLISHED'));

      expect((await get(path, {})).statusCode).toBe(200);
    });

    it('only the submitter, reviewers and admin get submitterUserId (#591)', async () => {
      repo.findBySlug.mockResolvedValue(cardRow('PUBLISHED'));

      expect((await get('', {})).json()).not.toHaveProperty('submitterUserId');
      expect((await get('', STRANGER)).json()).not.toHaveProperty('submitterUserId');
      for (const who of [SUBMITTER, REVIEWER, ADMIN]) {
        expect((await get('', who)).json()).toHaveProperty('submitterUserId');
      }
    });

    it.each(['DRAFT', 'SUBMITTED', 'WITHDRAWN'])(
      'a %s card 404s without a token on every read (#591)',
      async (status) => {
        repo.findBySlug.mockResolvedValue(cardRow(status));

        for (const path of paths) {
          const res = await get(path, {});
          expect(res.statusCode).toBe(404);
          expect(res.body).not.toContain('Acme');
        }
      },
    );

    it('status changes still 401 without a token', async () => {
      repo.findBySlug.mockResolvedValue(cardRow('DRAFT'));

      expect((await move('SUBMITTED', {})).statusCode).toBe(401);
    });

    it.each(['DRAFT', 'SUBMITTED'])(
      'a %s card 404s for a stranger on every read',
      async (status) => {
        repo.findBySlug.mockResolvedValue(cardRow(status));

        for (const path of paths) {
          const res = await get(path, STRANGER);
          expect(res.statusCode).toBe(404);
          expect(res.body).not.toContain('Acme');
        }
      },
    );

    it.each([
      ['submitter', SUBMITTER],
      ['evaluation-reviewer', REVIEWER],
      ['admin', ADMIN],
    ])('a SUBMITTED card is readable by the %s', async (_who, headers) => {
      repo.findBySlug.mockResolvedValue(cardRow('SUBMITTED'));

      for (const path of paths) {
        expect((await get(path, headers)).statusCode).toBe(200);
      }
    });
  });

  describe('status changes', () => {
    it.each([
      // from, to, caller, expected
      ['DRAFT', 'SUBMITTED', SUBMITTER, 201],
      ['DRAFT', 'SUBMITTED', REVIEWER, 403],
      ['DRAFT', 'SUBMITTED', ADMIN, 403],
      ['DRAFT', 'SUBMITTED', STRANGER, 404],
      ['SUBMITTED', 'PUBLISHED', REVIEWER, 201],
      ['SUBMITTED', 'PUBLISHED', ADMIN, 201],
      ['SUBMITTED', 'PUBLISHED', SUBMITTER, 403],
      ['SUBMITTED', 'PUBLISHED', SUBMITTER_REVIEWER, 403],
      ['SUBMITTED', 'PUBLISHED', SUBMITTER_ADMIN, 403],
      ['SUBMITTED', 'PUBLISHED', STRANGER, 404],
      ['SUBMITTED', 'DRAFT', SUBMITTER, 201],
      ['SUBMITTED', 'DRAFT', REVIEWER, 201],
      ['SUBMITTED', 'DRAFT', STRANGER, 404],
      ['PUBLISHED', 'WITHDRAWN', REVIEWER, 201],
      ['PUBLISHED', 'WITHDRAWN', ADMIN, 201],
      ['PUBLISHED', 'WITHDRAWN', SUBMITTER, 201],
      ['PUBLISHED', 'WITHDRAWN', SUBMITTER_ADMIN, 201],
      ['PUBLISHED', 'WITHDRAWN', STRANGER, 403],
    ] as const)('%s → %s by %o: %i', async (from, to, headers, expected) => {
      repo.findBySlug.mockResolvedValue(cardRow(from));

      const res = await move(to, headers);

      expect(res.statusCode).toBe(expected);
      if (expected === 201) {
        // Written in the move's transaction.
        expect(audit.emitSync).toHaveBeenCalledWith(
          expect.objectContaining({ actorUserId: cognitoSubAsUuid(headers['x-test-user']) }),
          'tx',
        );
      } else {
        expect(repo.moveStatus).not.toHaveBeenCalled();
        expect(audit.emitSync).not.toHaveBeenCalled();
      }
    });
  });
  describe('Sandbox model package (#586)', () => {
    // `package.json` under the package's id; `package` is the alias.
    const getPackage = (headers: Record<string, string> = {}, file = 'package.json') =>
      app.inject({
        method: 'GET',
        url: `/v2/prediction/model-cards/acme-triage-v1/${file}`,
        headers,
      });

    /** A stored package; its members deliberately not in canonical order. */
    const stored = (status: 'PUBLISHED' | 'WITHDRAWN') => ({
      id: 'pkg-1',
      modelCardId: '11111111-1111-1111-1111-111111111111',
      status,
      document: `{"profile":"aiforgood-sandbox-model-package/0.1","status":"${status.toLowerCase()}","issuedAt":"2026-12-01T09:00:00.000Z"}`,
      jcsSha256: 'a'.repeat(64),
      kid: 'kid-1',
      issuedAt: NOW,
      createdAt: NOW,
    });

    it('serves a published card’s package anonymously, byte for byte as stored', async () => {
      repo.findBySlug.mockResolvedValue(cardRow('PUBLISHED'));
      repo.latestPackage.mockResolvedValue(stored('PUBLISHED'));

      const res = await getPackage();

      expect(res.statusCode, res.body).toBe(200);
      expect(res.headers['x-package-status']).toBe('published');
      expect(res.headers['content-type']).toMatch(/^application\/json/);
      expect(res.body).toBe(stored('PUBLISHED').document);
    });

    it('serves the same package at the `package` alias', async () => {
      repo.findBySlug.mockResolvedValue(cardRow('PUBLISHED'));
      repo.latestPackage.mockResolvedValue(stored('PUBLISHED'));

      const res = await getPackage({}, 'package');

      expect(res.statusCode, res.body).toBe(200);
      expect(res.body).toBe(stored('PUBLISHED').document);
    });

    it('answers 410 anonymously for a withdrawn card, with its withdrawn package', async () => {
      repo.findBySlug.mockResolvedValue(cardRow('WITHDRAWN'));
      repo.latestPackage.mockResolvedValue(stored('WITHDRAWN'));

      const res = await getPackage();

      expect(res.statusCode).toBe(410);
      expect(res.headers['x-package-status']).toBe('withdrawn');
      expect(res.body).toBe(stored('WITHDRAWN').document);
    });

    it('answers 404 for a card published before packages were issued, saying so', async () => {
      repo.findBySlug.mockResolvedValue(cardRow('PUBLISHED'));

      const res = await getPackage();

      expect(res.statusCode).toBe(404);
      expect(res.json()).toMatchObject({ reason: 'no-package-issued' });
    });

    it.each([
      ['DRAFT', {}, 404],
      ['DRAFT', STRANGER, 404],
      ['DRAFT', SUBMITTER, 409],
      ['SUBMITTED', REVIEWER, 409],
    ] as const)('a %s card, asked by %o: %i', async (status, headers, expected) => {
      repo.findBySlug.mockResolvedValue(cardRow(status));

      expect((await getPackage(headers)).statusCode).toBe(expected);
    });
  });

  describe('edit (#651)', () => {
    const patch = (headers: Record<string, string>, payload: unknown) =>
      app.inject({
        method: 'PATCH',
        url: '/v2/prediction/model-cards/acme-triage-v1',
        headers,
        payload: payload as Record<string, unknown>,
      });

    it.each([
      // status, caller, expected
      ['DRAFT', SUBMITTER, 200],
      ['DRAFT', SUBMITTER_ADMIN, 200],
      ['DRAFT', REVIEWER, 403],
      ['DRAFT', ADMIN, 403],
      ['DRAFT', STRANGER, 404],
      ['SUBMITTED', SUBMITTER, 409],
      ['PUBLISHED', SUBMITTER, 409],
      ['WITHDRAWN', SUBMITTER, 409],
      ['PUBLISHED', STRANGER, 403],
    ] as const)('PATCH on a %s card by %o: %i', async (status, headers, expected) => {
      repo.findBySlug.mockResolvedValue(cardRow(status));

      const res = await patch(headers, { clinicalSummary: 'Flags pneumothorax.' });

      expect(res.statusCode).toBe(expected);
      if (expected === 200) {
        expect(repo.update).toHaveBeenCalledWith(
          '11111111-1111-4111-8111-111111111111',
          expect.objectContaining({ clinicalSummary: 'Flags pneumothorax.' }),
        );
        expect(audit.emitSync).toHaveBeenCalledWith(
          expect.objectContaining({
            action: 'modelcard.updated',
            payload: expect.objectContaining({ fields: ['clinicalSummary'] }),
          }),
        );
      } else {
        expect(repo.update).not.toHaveBeenCalled();
        expect(audit.emitSync).not.toHaveBeenCalled();
      }
    });

    it('re-validates a new intended-use statement', async () => {
      repo.findBySlug.mockResolvedValue(cardRow('DRAFT'));
      const ius = {
        v: 1,
        medicalPurpose: 'diagnosis',
        intendedClinicalPathway: 'standalone',
        foreseeableMisuse: 'Not for paediatric films.',
        contraindications: '',
        riskTier: 'IV',
      };

      const res = await patch(SUBMITTER, { intendedUse: ius });

      expect(res.statusCode).toBe(200);
      expect(intendedUse.validate).toHaveBeenCalledWith(ius);
      expect(repo.update).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ intendedUse: ius }),
      );
    });

    it.each([{}, { slug: 'renamed' }, { status: 'PUBLISHED' }])(
      'refuses a body that edits nothing editable: %o',
      async (payload) => {
        repo.findBySlug.mockResolvedValue(cardRow('DRAFT'));

        expect((await patch(SUBMITTER, payload)).statusCode).toBe(400);
        expect(repo.update).not.toHaveBeenCalled();
      },
    );

    it('401s without a token', async () => {
      expect((await patch({}, { clinicalSummary: 'x' })).statusCode).toBe(401);
    });
  });

  describe('mine (#651)', () => {
    it("lists the caller's own cards in every status", async () => {
      repo.listBySubmitter.mockResolvedValue([cardRow('DRAFT'), cardRow('PUBLISHED')]);

      const res = await app.inject({
        method: 'GET',
        url: '/v2/prediction/model-cards/mine',
        headers: SUBMITTER,
      });

      expect(res.statusCode).toBe(200);
      expect(repo.listBySubmitter).toHaveBeenCalledWith(cognitoSubAsUuid('submitter'));
      expect(res.json()).toEqual({
        items: [
          expect.objectContaining({ slug: 'acme-triage-v1', status: 'DRAFT', riskTier: 'III' }),
          expect.objectContaining({ status: 'PUBLISHED', medicalPurpose: 'triage' }),
        ],
      });
      expect(res.body).not.toContain('submitterUserId');
    });

    it('401s without a token, rather than being read as a slug', async () => {
      const res = await app.inject({ method: 'GET', url: '/v2/prediction/model-cards/mine' });
      expect(res.statusCode).toBe(401);
      expect(repo.findBySlug).not.toHaveBeenCalled();
    });
  });

  describe('declared datasets (#820)', () => {
    const patch = (payload: unknown) =>
      app.inject({
        method: 'PATCH',
        url: '/v2/prediction/model-cards/acme-triage-v1',
        headers: SUBMITTER,
        payload: payload as Record<string, unknown>,
      });

    it.each([
      [
        'both a catalogue dataset and a web address',
        { role: 'TRAINING', datasetSlug: 'idrid-grading', externalUrl: 'https://example.org/d' },
      ],
      ['neither', { role: 'TRAINING' }],
      ['a web address with no name', { role: 'TRAINING', externalUrl: 'https://example.org/d' }],
      [
        'an address that is not http or https',
        { role: 'TRAINING', externalUrl: 'javascript:alert(1)', externalName: 'x' },
      ],
      ['an unknown role', { role: 'PRETRAINING', datasetSlug: 'idrid-grading' }],
    ])('refuses a reference with %s', async (_what, ref) => {
      repo.findBySlug.mockResolvedValue(cardRow('DRAFT'));

      const res = await patch({ datasetRefs: [ref] });

      expect(res.statusCode).toBe(400);
      expect(repo.update).not.toHaveBeenCalled();
    });

    it('refuses the same dataset twice in the same role', async () => {
      repo.findBySlug.mockResolvedValue(cardRow('DRAFT'));
      const ref = { role: 'TRAINING', datasetSlug: 'idrid-grading' };

      expect((await patch({ datasetRefs: [ref, ref] })).statusCode).toBe(400);
    });

    it('refuses a catalogue dataset the submitter cannot see', async () => {
      repo.findBySlug.mockResolvedValue(cardRow('DRAFT'));

      const res = await patch({ datasetRefs: [{ role: 'TRAINING', datasetSlug: 'private-ct' }] });

      expect(res.statusCode).toBe(400);
      expect(repo.update).not.toHaveBeenCalled();
    });

    it('an empty list clears the declared datasets', async () => {
      repo.findBySlug.mockResolvedValue(cardRow('DRAFT'));

      const res = await patch({ datasetRefs: [] });

      expect(res.statusCode).toBe(200);
      expect(repo.update).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ datasetRefs: [] }),
      );
    });

    const forDataset = (slug: string, headers: Record<string, string> = {}) =>
      app.inject({ method: 'GET', url: `/v2/prediction/datasets/${slug}/model-cards`, headers });

    it('lists the cards of a dataset without a token when the dataset is public', async () => {
      catalog.referenceFacts.mockResolvedValue(
        new Map([['idrid-grading', { slug: 'idrid-grading' }]]),
      );
      repo.findPublishedByDatasetSlug.mockResolvedValue([
        {
          slug: 'acme-triage-v1',
          modelDeveloper: 'Acme Health AI GmbH',
          versionMajorMinorPatch: '1.0.0',
          medicalPurpose: 'triage',
          riskTier: 'III',
          roles: ['TRAINING', 'EVALUATION'],
        },
      ]);

      const res = await forDataset('idrid-grading');

      expect(res.statusCode).toBe(200);
      expect(res.json().items).toHaveLength(1);
      expect(catalog.referenceFacts).toHaveBeenCalledWith(['idrid-grading'], undefined);
    });

    it('404s for a dataset the caller may not see', async () => {
      const res = await forDataset('private-ct', STRANGER);

      expect(res.statusCode).toBe(404);
      expect(repo.findPublishedByDatasetSlug).not.toHaveBeenCalled();
    });

    it('400s on a slug that cannot be a dataset slug', async () => {
      expect((await forDataset('Not_A_Slug')).statusCode).toBe(400);
    });
  });
});
