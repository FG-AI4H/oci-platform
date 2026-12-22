import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { AuditEmitter } from '@oci/audit';
import {
  PublicModelCardSchema,
  SandboxModelPackageSchema,
  type CreateModelCardRequest,
  type IntendedUseStatement,
} from '@oci/shared-types';
import { verifySignedArtefact } from '@oci/auth';
import type { CognitoAccessTokenPayload } from 'aws-jwt-verify/jwt-model';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cognitoSubAsUuid } from '../../auth/cognito-sub.js';
import {
  ArtefactSigningKeyService,
  ArtefactSigningUnavailableError,
} from '../artefact-signing/artefact-signing-key.service.js';
import type { CatalogService, DatasetReferenceFacts } from '../catalog/catalog.service.js';
import type { ModelCardEvidenceService } from '../evaluation/model-card-evidence.service.js';
import type { ModelCardPerformance } from '../evaluation/model-card-evidence.js';
import { IntendedUseService } from '../intended-use/intended-use.service.js';
import { PredictionRepository } from './prediction.repository.js';
import { PredictionService } from './prediction.service.js';
import { sandboxModelPackageJcsSha256 } from './renderers/sandbox-model-package.js';

const IUS = {
  v: 1,
  medicalPurpose: 'triage',
  foreseeableMisuse: 'Used outside the validated adult population.',
  contraindications: '',
  riskTier: 'III',
} as unknown as IntendedUseStatement;

function body(overrides: Partial<CreateModelCardRequest> = {}): CreateModelCardRequest {
  return {
    slug: 'acme-triage-v1',
    intendedUse: IUS,
    modelClass: 'lmm',
    architectureSummary: 'Transformer decoder, 7B params.',
    trainingDataLineage: {},
    parentModelCardId: null,
    versionMajorMinorPatch: '1.0.0',
    changeJustification: null,
    materialChange: false,
    trainingDataJurisdictions: ['CH', 'EU'],
    datasetRefs: [],
    generativeAi: true,
    lmmSpecificLimitations: null,
    modelDeveloper: 'Acme Health AI GmbH',
    developerContact: 'regulatory@acme.example',
    clinicalSummary: null,
    regulatoryApproval: null,
    knownBiasesOrEthicalConsiderations: null,
    biasMitigationApproaches: null,
    ongoingMaintenance: null,
    securityPosture: null,
    ...overrides,
  } as CreateModelCardRequest;
}

function actor(): CognitoAccessTokenPayload {
  return { sub: 'submitter-sub', username: 'submitter' } as unknown as CognitoAccessTokenPayload;
}

function dbRow(over: Record<string, unknown> = {}) {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    slug: 'acme-triage-v1',
    submitterUserId: cognitoSubAsUuid(actor().sub),
    intendedUse: IUS,
    modelClass: 'lmm',
    architectureSummary: 'Transformer decoder, 7B params.',
    trainingDataLineage: {},
    parentModelCardId: null,
    versionMajorMinorPatch: '1.0.0',
    changeJustification: null,
    materialChange: false,
    trainingDataJurisdictions: ['CH', 'EU'],
    datasetRefs: [],
    generativeAi: true,
    lmmSpecificLimitations: null,
    status: 'DRAFT',
    modelDeveloper: 'Acme Health AI GmbH',
    developerContact: 'regulatory@acme.example',
    clinicalSummary: null,
    regulatoryApproval: null,
    knownBiasesOrEthicalConsiderations: null,
    biasMitigationApproaches: null,
    ongoingMaintenance: null,
    securityPosture: null,
    artefactRef: null,
    imageDigest: null,
    licence: null,
    ioSchema: null,
    runtime: null,
    sbomRef: null,
    publishedAt: null,
    createdAt: new Date('2026-07-26T00:00:00.000Z'),
    updatedAt: new Date('2026-07-26T00:00:00.000Z'),
    ...over,
  };
}

interface RepoMock {
  create: ReturnType<typeof vi.fn>;
  findBySlug: ReturnType<typeof vi.fn>;
  findById: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
  moveStatus: ReturnType<typeof vi.fn>;
  latestPackage: ReturnType<typeof vi.fn>;
  issueWithdrawnPackage: ReturnType<typeof vi.fn>;
  searchPublished: ReturnType<typeof vi.fn>;
  findPublishedByDatasetSlug: ReturnType<typeof vi.fn>;
}

let repo: RepoMock;
/** The packages the fake repository stored (#586), oldest first. */
let issuedPackages: Array<Record<string, unknown> & { document: string; jcsSha256: string }>;
let intendedUse: { validate: ReturnType<typeof vi.fn> };
let audit: { emit: ReturnType<typeof vi.fn>; emitSync: ReturnType<typeof vi.fn> };
let evidence: {
  performanceFor: ReturnType<typeof vi.fn>;
  packageEvidenceFor: ReturnType<typeof vi.fn>;
  taskExists: ReturnType<typeof vi.fn>;
};
let catalog: { referenceFacts: ReturnType<typeof vi.fn> };
let service: PredictionService;
// A local ES256 key (NODE_ENV=test): the package is signed as on dev, minus KMS.
let signingKey: ArtefactSigningKeyService;

const NO_EVIDENCE: ModelCardPerformance = { entries: [], retracted: 0, notEstimable: 0 };

beforeEach(() => {
  repo = {
    create: vi.fn(),
    findBySlug: vi.fn(),
    findById: vi.fn(),
    update: vi.fn(),
    // The repository's transaction as the service sees it: the move (on the
    // card the last findBySlug returned), the package, then `record` with the
    // transaction ('tx' here), which writes the events.
    moveStatus: vi.fn(
      async (args: {
        id: string;
        to: string;
        at: Date;
        issue: Record<string, unknown> | null;
        record: (tx: unknown, card: unknown, issued: unknown) => Promise<void>;
      }) => {
        const base = (await repo.findBySlug.mock.results.at(-1)?.value) as ReturnType<typeof dbRow>;
        const card = {
          ...base,
          status: args.to,
          publishedAt: args.to === 'PUBLISHED' ? args.at : base.publishedAt,
        };
        const issued =
          args.issue === null
            ? null
            : { id: `pkg-${issuedPackages.length + 1}`, modelCardId: args.id, ...args.issue };
        if (issued) issuedPackages.push(issued as unknown as (typeof issuedPackages)[number]);
        await args.record('tx', card, issued);
        return card;
      },
    ),
    latestPackage: vi.fn(async () => issuedPackages.at(-1) ?? null),
    // The late WITHDRAWN package (#586): stored once, with its event.
    issueWithdrawnPackage: vi.fn(
      async (args: {
        modelCardId: string;
        issue: Record<string, unknown>;
        record: (tx: unknown, issued: unknown) => Promise<void>;
      }) => {
        if (issuedPackages.some((p) => p.status === 'WITHDRAWN')) return null;
        const issued = {
          id: `pkg-${issuedPackages.length + 1}`,
          modelCardId: args.modelCardId,
          ...args.issue,
        };
        issuedPackages.push(issued as unknown as (typeof issuedPackages)[number]);
        await args.record('tx', issued);
        return issued;
      },
    ),
    searchPublished: vi.fn(),
    findPublishedByDatasetSlug: vi.fn(),
  };
  issuedPackages = [];
  intendedUse = { validate: vi.fn().mockReturnValue(IUS) };
  audit = { emit: vi.fn().mockResolvedValue(undefined), emitSync: vi.fn().mockResolvedValue({}) };
  evidence = {
    performanceFor: vi.fn().mockResolvedValue(NO_EVIDENCE),
    packageEvidenceFor: vi
      .fn()
      .mockResolvedValue({ results: [], ranContainer: false, containerImageDigests: [] }),
    taskExists: vi.fn().mockResolvedValue(true),
  };
  // By default the caller sees no dataset at all.
  catalog = { referenceFacts: vi.fn().mockResolvedValue(new Map()) };
  signingKey = new ArtefactSigningKeyService();
  service = new PredictionService(
    repo as unknown as PredictionRepository,
    intendedUse as unknown as IntendedUseService,
    audit as unknown as AuditEmitter,
    evidence as unknown as ModelCardEvidenceService,
    catalog as unknown as CatalogService,
    signingKey,
  );
});

describe('PredictionService.submit', () => {
  it('validates the IUS, persists the model card, and emits an audit event', async () => {
    repo.findBySlug.mockResolvedValue(null);
    repo.create.mockResolvedValue(dbRow());

    const out = await service.submit(body(), actor());

    expect(intendedUse.validate).toHaveBeenCalledWith(IUS);
    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({ slug: 'acme-triage-v1', modelClass: 'lmm' }),
    );
    expect(audit.emitSync).toHaveBeenCalledWith(
      expect.objectContaining({
        module: 'prediction',
        action: 'modelcard.created',
        subjectType: 'model-card',
      }),
    );
    expect(out.slug).toBe('acme-triage-v1');
    expect(out.modelClass).toBe('lmm');
  });

  it('409s when the slug already exists — no write, no audit', async () => {
    repo.findBySlug.mockResolvedValue(dbRow());

    await expect(service.submit(body(), actor())).rejects.toBeInstanceOf(ConflictException);
    expect(repo.create).not.toHaveBeenCalled();
    expect(audit.emitSync).not.toHaveBeenCalled();
  });

  it('404s when a declared semver parent does not exist', async () => {
    repo.findById.mockResolvedValue(null);

    await expect(
      service.submit(body({ parentModelCardId: '22222222-2222-2222-2222-222222222222' }), actor()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.create).not.toHaveBeenCalled();
  });
});

describe('PredictionService.changeStatus', () => {
  it('moves DRAFT → SUBMITTED and emits an audit event', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'DRAFT' }));

    const out = await service.changeStatus('acme-triage-v1', { status: 'SUBMITTED' }, actor());

    expect(repo.moveStatus).toHaveBeenCalledWith(
      expect.objectContaining({
        id: '11111111-1111-1111-1111-111111111111',
        from: 'DRAFT',
        to: 'SUBMITTED',
        issue: null,
      }),
    );
    // Written in the move's transaction.
    expect(audit.emitSync).toHaveBeenCalledWith(
      expect.objectContaining({
        module: 'prediction',
        action: 'modelcard.status.changed',
        payload: expect.objectContaining({ from: 'DRAFT', to: 'SUBMITTED' }),
      }),
      'tx',
    );
    expect(out.status).toBe('SUBMITTED');
  });

  it('400s on an illegal transition and names the allowed moves — no write, no audit', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'DRAFT' }));

    await expect(
      service.changeStatus('acme-triage-v1', { status: 'PUBLISHED' }, actor()),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.changeStatus('acme-triage-v1', { status: 'PUBLISHED' }, actor()),
    ).rejects.toMatchObject({ message: expect.stringContaining('SUBMITTED') });
    expect(repo.moveStatus).not.toHaveBeenCalled();
    expect(audit.emitSync).not.toHaveBeenCalled();
  });

  it('409s when the card is already in the requested status', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'PUBLISHED' }));

    await expect(
      service.changeStatus('acme-triage-v1', { status: 'PUBLISHED' }, actor()),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(repo.moveStatus).not.toHaveBeenCalled();
  });

  it('refuses to move out of the terminal WITHDRAWN status', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'WITHDRAWN' }));

    await expect(
      service.changeStatus('acme-triage-v1', { status: 'PUBLISHED' }, actor()),
    ).rejects.toMatchObject({ message: expect.stringContaining('terminal') });
    expect(repo.moveStatus).not.toHaveBeenCalled();
  });

  it('404s when the model card does not exist', async () => {
    repo.findBySlug.mockResolvedValue(null);

    await expect(
      service.changeStatus('nope', { status: 'SUBMITTED' }, actor()),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('PredictionService.modelFactsLabel (#261)', () => {
  it('renders the WHO Fig. 7 sections from the card + IUS', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'PUBLISHED' }));

    const label = await service.modelFactsLabel('acme-triage-v1', actor());

    expect(label.v).toBe(1);
    expect(label.summary.developer).toBe('Acme Health AI GmbH');
    expect(label.summary.status).toBe('PUBLISHED');
    expect(label.mechanism.modelClass).toBe('lmm');
    expect(label.warnings.riskTier).toBe('III');
    expect(label.usesAndDirections.medicalPurpose).toBe('triage');
    expect(label.generalisability.trainingDataJurisdictions).toEqual(['CH', 'EU']);
  });

  it('declares its gaps rather than silently omitting them', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'PUBLISHED' }));

    const label = await service.modelFactsLabel('acme-triage-v1', actor());

    // No evaluations linked, no subgroup report, no clinical summary on the fixture.
    expect(label.validationAndPerformance.entries).toEqual([]);
    expect(label.validationAndPerformance.subgroupAvailable).toBe(false);
    expect(label.gaps.join(' ')).toContain('no evaluation results');
    expect(label.gaps.join(' ')).toContain('Per-subgroup performance');
    // A missing discontinue-use policy must not read as "safe to keep using".
    expect(label.discontinueUse.statement).toContain('not evidence of continued validity');
  });

  it('reads the performance rows for this card through the evaluation module (#587)', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'PUBLISHED' }));

    await service.modelFactsLabel('acme-triage-v1', actor());

    expect(evidence.performanceFor).toHaveBeenCalledWith(dbRow().id);
  });

  it('never reads evidence for a card the caller may not see', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'SUBMITTED' }));

    await expect(service.modelFactsLabel('acme-triage-v1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(evidence.performanceFor).not.toHaveBeenCalled();
  });

  it('refuses to render a label for a DRAFT card', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'DRAFT' }));

    await expect(service.modelFactsLabel('acme-triage-v1', actor())).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('404s for an unknown slug', async () => {
    repo.findBySlug.mockResolvedValue(null);

    await expect(service.modelFactsLabel('nope', actor())).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('renders markdown with the WHO section headings', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'PUBLISHED' }));

    const md = await service.modelFactsMarkdown('acme-triage-v1', actor());

    for (const heading of [
      '# Model Facts —',
      '## Summary',
      '## Mechanism',
      '## Validation & performance',
      '## Uses & directions',
      '## Warnings',
      '## Generalisability',
      '## When to discontinue use',
      '## Known gaps in this label',
    ]) {
      expect(md).toContain(heading);
    }
  });
});

/** Fields kept off the public card (#591); given values so their absence is meaningful. */
const PRIVATE_VALUES = {
  securityPosture: 'Pen-tested quarterly; model weights encrypted at rest.',
  trainingDataLineage: { source: 's3://internal-bucket/training' },
  parentModelCardId: '22222222-2222-2222-2222-222222222222',
  changeJustification: 'Internal: retrained after reviewer feedback.',
};
const PRIVATE_KEYS = ['submitterUserId', ...Object.keys(PRIVATE_VALUES)];
const PUBLIC_KEYS = Object.keys(PublicModelCardSchema.shape).sort();

function stranger(): CognitoAccessTokenPayload {
  return {
    sub: 'stranger-sub',
    'cognito:groups': ['participant'],
  } as unknown as CognitoAccessTokenPayload;
}

function reviewer(group: string): CognitoAccessTokenPayload {
  return { sub: 'reviewer-sub', 'cognito:groups': [group] } as unknown as CognitoAccessTokenPayload;
}

describe('PredictionService — public reads (#591)', () => {
  it('serves a PUBLISHED card anonymously as the public card', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'PUBLISHED', ...PRIVATE_VALUES }));

    const out = await service.getBySlug('acme-triage-v1');

    expect(out.slug).toBe('acme-triage-v1');
    expect(Object.keys(out).sort()).toEqual(PUBLIC_KEYS);
  });

  it('serves a signed-in stranger the public card too', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'PUBLISHED', ...PRIVATE_VALUES }));

    const out = await service.getBySlug('acme-triage-v1', stranger());

    expect(Object.keys(out).sort()).toEqual(PUBLIC_KEYS);
    for (const key of PRIVATE_KEYS) expect(out).not.toHaveProperty(key);
    // The CHAI developer-contact disclosure is meant to be published.
    expect(out).toHaveProperty('developerContact', 'regulatory@acme.example');
  });

  it.each([
    ['submitter', () => actor()],
    ['evaluation-reviewer', () => reviewer('evaluation-reviewer')],
    ['admin', () => reviewer('admin')],
  ])('serves the %s the full card', async (_who, who) => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'PUBLISHED', ...PRIVATE_VALUES }));

    const out = await service.getBySlug('acme-triage-v1', who());

    expect(out).toMatchObject({
      submitterUserId: cognitoSubAsUuid(actor().sub),
      ...PRIVATE_VALUES,
    });
  });

  it.each(['DRAFT', 'SUBMITTED', 'WITHDRAWN'])(
    '404s an anonymous read of a %s card, same as an unknown slug',
    async (status) => {
      repo.findBySlug.mockResolvedValue(dbRow({ status }));

      await expect(service.getBySlug('acme-triage-v1')).rejects.toBeInstanceOf(NotFoundException);
      await expect(service.modelFactsLabel('acme-triage-v1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      await expect(service.modelFactsMarkdown('acme-triage-v1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    },
  );

  it('keeps the signed-in rules: the submitter sees their own DRAFT, with submitterUserId', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'DRAFT' }));

    const out = await service.getBySlug('acme-triage-v1', actor());

    expect(out).toHaveProperty('submitterUserId', cognitoSubAsUuid(actor().sub));
  });

  it('renders the Model Facts Label anonymously for a PUBLISHED card', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'PUBLISHED' }));

    const label = await service.modelFactsLabel('acme-triage-v1');

    expect(label.modelCardSlug).toBe('acme-triage-v1');
  });
});

describe('PredictionService.listPublished (#591)', () => {
  it('passes the filters through and turns page/limit into an offset', async () => {
    repo.searchPublished.mockResolvedValue({ rows: [], total: 0 });

    await service.listPublished({
      q: 'retina',
      modelClass: 'classical',
      jurisdiction: 'CH',
      sort: 'name',
      page: 3,
      limit: 10,
    });

    expect(repo.searchPublished).toHaveBeenCalledWith({
      q: 'retina',
      modelClass: 'classical',
      jurisdiction: 'CH',
      sort: 'name',
      offset: 20,
      limit: 10,
    });
  });

  it('reports page metadata from the total', async () => {
    repo.searchPublished.mockResolvedValue({ rows: [], total: 51 });

    const out = await service.listPublished({ sort: 'recent', page: 2, limit: 25 });

    expect(out).toEqual({ items: [], total: 51, page: 2, pageSize: 25, totalPages: 3 });
  });

  it('reports one page, not zero, when nothing matches', async () => {
    repo.searchPublished.mockResolvedValue({ rows: [], total: 0 });

    const out = await service.listPublished({ sort: 'recent', page: 1, limit: 25 });

    expect(out.totalPages).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Declared datasets (#820)
// ---------------------------------------------------------------------------

const IDRID: DatasetReferenceFacts = {
  slug: 'idrid-grading',
  name: 'IDRiD disease grading',
  modalities: ['Fundus photography'],
  formats: ['image/jpeg', 'text/csv'],
  licence: 'CC-BY-4.0',
  latestVersion: '1.2.0',
  latestManifestSha256: 'a'.repeat(64),
  crossBorderSharingPermitted: null,
  jurisdictionsEligible: [],
  sharingTermsVersion: null,
};

function seenBy(...facts: DatasetReferenceFacts[]) {
  return new Map(facts.map((f) => [f.slug, f]));
}

function refRow(over: Record<string, unknown> = {}) {
  return {
    id: '22222222-2222-2222-2222-222222222222',
    modelCardId: '11111111-1111-1111-1111-111111111111',
    position: 0,
    role: 'TRAINING',
    datasetSlug: 'idrid-grading',
    manifestVersion: '1.0.0',
    manifestSha256: 'b'.repeat(64),
    externalUrl: null,
    externalName: null,
    note: 'Training split only',
    createdAt: new Date('2026-11-27T00:00:00.000Z'),
    ...over,
  };
}

function publishedResult(over: Record<string, unknown> = {}) {
  return {
    submissionId: '33333333-3333-3333-3333-333333333333',
    taskSlug: 'idrid-dr-grading',
    taskName: 'Diabetic retinopathy grading',
    datasetSlug: 'idrid-grading',
    datasetVersion: '1.2.0',
    standing: 'PUBLISHED',
    ...over,
  };
}

describe('PredictionService: declared datasets (#820)', () => {
  it('pins the catalogue version current when the reference is saved', async () => {
    repo.findBySlug.mockResolvedValue(null);
    repo.create.mockResolvedValue(dbRow());
    catalog.referenceFacts.mockResolvedValue(seenBy(IDRID));

    await service.submit(
      body({
        datasetRefs: [
          { role: 'TRAINING', datasetSlug: 'idrid-grading', note: 'Training split only' },
          {
            role: 'EVALUATION',
            externalUrl: 'https://doi.org/10.5555/example',
            externalName: 'Messidor-2',
          },
        ],
      }),
      actor(),
    );

    expect(catalog.referenceFacts).toHaveBeenCalledWith(['idrid-grading'], actor());
    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        datasetRefs: [
          {
            role: 'TRAINING',
            datasetSlug: 'idrid-grading',
            manifestVersion: '1.2.0',
            manifestSha256: 'a'.repeat(64),
            externalUrl: null,
            externalName: null,
            note: 'Training split only',
          },
          {
            role: 'EVALUATION',
            datasetSlug: null,
            manifestVersion: null,
            manifestSha256: null,
            externalUrl: 'https://doi.org/10.5555/example',
            externalName: 'Messidor-2',
            note: null,
          },
        ],
      }),
    );
  });

  it('refuses a dataset the submitter cannot see, the same way as one that does not exist', async () => {
    repo.findBySlug.mockResolvedValue(null);

    await expect(
      service.submit(
        body({ datasetRefs: [{ role: 'TRAINING', datasetSlug: 'hospital-private-ct' }] }),
        actor(),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(repo.create).not.toHaveBeenCalled();
    expect(audit.emitSync).not.toHaveBeenCalled();
  });

  it('keeps the pin of a dataset the card already declared when it is edited', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ datasetRefs: [refRow()] }));
    repo.update.mockResolvedValue(dbRow({ datasetRefs: [refRow({ note: 'Reworded' })] }));
    // The catalogue has moved on to 1.2.0 since the reference was saved at 1.0.0.
    catalog.referenceFacts.mockResolvedValue(seenBy(IDRID));

    await service.update(
      'acme-triage-v1',
      { datasetRefs: [{ role: 'TRAINING', datasetSlug: 'idrid-grading', note: 'Reworded' }] },
      actor(),
    );

    expect(repo.update).toHaveBeenCalledWith(
      '11111111-1111-1111-1111-111111111111',
      expect.objectContaining({
        datasetRefs: [
          expect.objectContaining({
            datasetSlug: 'idrid-grading',
            manifestVersion: '1.0.0',
            manifestSha256: 'b'.repeat(64),
            note: 'Reworded',
          }),
        ],
      }),
    );
  });

  it('leaves the declared datasets alone when an edit does not send them', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ datasetRefs: [refRow()] }));
    repo.update.mockResolvedValue(dbRow({ datasetRefs: [refRow()] }));

    await service.update('acme-triage-v1', { clinicalSummary: 'Reworded' }, actor());

    expect(repo.update.mock.calls[0]?.[1]).toHaveProperty('datasetRefs', undefined);
  });

  it('serves the public a dataset they may see with its catalogue facts', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'PUBLISHED', datasetRefs: [refRow()] }));
    catalog.referenceFacts.mockResolvedValue(seenBy(IDRID));

    const out = await service.getBySlug('acme-triage-v1');

    expect(out.datasetRefs).toEqual([
      {
        role: 'TRAINING',
        kind: 'CATALOGUE',
        datasetSlug: 'idrid-grading',
        externalUrl: null,
        externalName: null,
        note: 'Training split only',
        manifestVersion: '1.0.0',
        manifestSha256: 'b'.repeat(64),
        dataset: {
          name: 'IDRiD disease grading',
          modalities: ['Fundus photography'],
          formats: ['image/jpeg', 'text/csv'],
          licence: 'CC-BY-4.0',
          latestVersion: '1.2.0',
        },
      },
    ]);
  });

  it('serves the public only the role of a dataset they may not see', async () => {
    repo.findBySlug.mockResolvedValue(
      dbRow({
        status: 'PUBLISHED',
        datasetRefs: [refRow({ datasetSlug: 'hospital-private-ct', note: 'Site A, 2024' })],
      }),
    );

    const out = await service.getBySlug('acme-triage-v1', stranger());

    expect(out.datasetRefs).toEqual([
      {
        role: 'TRAINING',
        kind: 'WITHHELD',
        datasetSlug: null,
        externalUrl: null,
        externalName: null,
        note: null,
        manifestVersion: null,
        manifestSha256: null,
        dataset: null,
      },
    ]);
    expect(JSON.stringify(out)).not.toContain('hospital-private-ct');
    expect(JSON.stringify(out)).not.toContain('Site A');
  });

  it('keeps the slug for the submitter, who typed it, even without catalogue facts', async () => {
    repo.findBySlug.mockResolvedValue(
      dbRow({ datasetRefs: [refRow({ datasetSlug: 'hospital-private-ct' })] }),
    );

    const out = await service.getBySlug('acme-triage-v1', actor());

    expect(out.datasetRefs[0]).toMatchObject({
      kind: 'CATALOGUE',
      datasetSlug: 'hospital-private-ct',
      dataset: null,
    });
  });

  it('lists an external dataset with its address and name', async () => {
    repo.findBySlug.mockResolvedValue(
      dbRow({
        status: 'PUBLISHED',
        datasetRefs: [
          refRow({
            datasetSlug: null,
            manifestVersion: null,
            manifestSha256: null,
            externalUrl: 'https://doi.org/10.5555/example',
            externalName: 'Messidor-2',
            note: null,
          }),
        ],
      }),
    );

    const out = await service.getBySlug('acme-triage-v1');

    expect(out.datasetRefs[0]).toMatchObject({
      kind: 'EXTERNAL',
      externalUrl: 'https://doi.org/10.5555/example',
      externalName: 'Messidor-2',
    });
    expect(catalog.referenceFacts).not.toHaveBeenCalled();
  });

  it('derives "evaluated on" from published results only, one line per task', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'PUBLISHED' }));
    evidence.performanceFor.mockResolvedValue({
      entries: [
        publishedResult(),
        publishedResult({ submissionId: '44444444-4444-4444-4444-444444444444' }),
        publishedResult({ taskSlug: 'other-task', standing: 'PROVISIONAL' }),
      ],
      retracted: 0,
      notEstimable: 0,
    });
    catalog.referenceFacts.mockResolvedValue(seenBy(IDRID));

    const out = await service.getBySlug('acme-triage-v1');

    expect(out.evaluatedOn).toEqual([
      {
        taskSlug: 'idrid-dr-grading',
        taskName: 'Diabetic retinopathy grading',
        datasetSlug: 'idrid-grading',
        datasetVersion: '1.2.0',
        dataset: expect.objectContaining({ name: 'IDRiD disease grading' }),
      },
    ]);
  });
});

describe('PredictionService.listForDataset (#820)', () => {
  it('lists the published cards that declare a dataset the caller may see', async () => {
    catalog.referenceFacts.mockResolvedValue(seenBy(IDRID));
    const items = [
      {
        slug: 'acme-triage-v1',
        modelDeveloper: 'Acme Health AI GmbH',
        versionMajorMinorPatch: '1.0.0',
        medicalPurpose: 'triage',
        riskTier: 'III',
        roles: ['TRAINING'],
      },
    ];
    repo.findPublishedByDatasetSlug.mockResolvedValue(items);

    await expect(service.listForDataset('idrid-grading')).resolves.toEqual({ items });
  });

  it('404s for a dataset the caller may not see, without reading any card', async () => {
    await expect(service.listForDataset('hospital-private-ct', stranger())).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(repo.findPublishedByDatasetSlug).not.toHaveBeenCalled();
  });
});

describe('PredictionService.modelIndex (#860)', () => {
  it('lists published cards with the declared datasets the public may see, and no other', async () => {
    repo.searchPublished.mockResolvedValue({
      rows: [{ slug: 'acme-triage-v1', versionMajorMinorPatch: '1.0.0', modelClass: 'lmm' }],
      total: 1,
    });
    repo.findBySlug.mockResolvedValue(
      dbRow({
        status: 'PUBLISHED',
        datasetRefs: [refRow(), refRow({ datasetSlug: 'hospital-private-ct' })],
      }),
    );
    catalog.referenceFacts.mockResolvedValue(seenBy(IDRID));

    const index = await service.modelIndex('https://dev.oci.ai4h.net');

    // Asked anonymously: no caller is passed to the catalogue.
    expect(catalog.referenceFacts).toHaveBeenCalledWith(['idrid-grading', 'hospital-private-ct']);
    expect(index.itemListElement[0]?.isBasedOn.map((d) => d.identifier)).toEqual(['idrid-grading']);
    expect(JSON.stringify(index)).not.toContain('hospital-private-ct');
  });
});

// ---------------------------------------------------------------------------
// AI for Good Sandbox model package (#586)
// ---------------------------------------------------------------------------

const PACKAGE_FIELDS = {
  artefactRef: 'https://models.example/acme-triage/1.0.0',
  licence: 'Apache-2.0',
};

describe('PredictionService: publishing issues the Sandbox model package (#586)', () => {
  const publish = () =>
    service.changeStatus(
      'acme-triage-v1',
      { status: 'PUBLISHED' },
      reviewer('evaluation-reviewer'),
    );

  it('refuses to publish a card the package cannot be rendered from, naming what is missing', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'SUBMITTED' }));

    const err = await publish().catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).getResponse()).toMatchObject({
      missingPackageFields: ['artefactRef', 'licence'],
    });
    expect(repo.moveStatus).not.toHaveBeenCalled();
    expect(audit.emitSync).not.toHaveBeenCalled();
  });

  it('needs the image digest when a linked result ran a container', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'SUBMITTED', ...PACKAGE_FIELDS }));
    evidence.packageEvidenceFor.mockResolvedValue({
      results: [],
      ranContainer: true,
      containerImageDigests: [],
    });

    await expect(publish()).rejects.toMatchObject({
      response: { missingPackageFields: ['imageDigest'] },
    });
  });

  it('refuses an image digest that none of the linked container runs recorded', async () => {
    const ran = `sha256:${'a'.repeat(64)}`;
    repo.findBySlug.mockResolvedValue(
      dbRow({ status: 'SUBMITTED', ...PACKAGE_FIELDS, imageDigest: `sha256:${'b'.repeat(64)}` }),
    );
    evidence.packageEvidenceFor.mockResolvedValue({
      results: [],
      ranContainer: true,
      containerImageDigests: [ran],
    });

    await expect(publish()).rejects.toMatchObject({
      response: { missingPackageFields: ['imageDigestUnmatched'] },
    });
    expect(repo.moveStatus).not.toHaveBeenCalled();

    repo.findBySlug.mockResolvedValue(
      dbRow({ status: 'SUBMITTED', ...PACKAGE_FIELDS, imageDigest: ran }),
    );
    await publish();
    expect(repo.moveStatus).toHaveBeenCalledTimes(1);
  });

  it('renders and signs the package before the move, then stores it with the move and its events', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'SUBMITTED', ...PACKAGE_FIELDS }));

    await publish();

    const args = repo.moveStatus.mock.calls[0]?.[0] as {
      at: Date;
      issue: { status: string; document: string; jcsSha256: string; kid: string; issuedAt: Date };
    };
    expect(args.issue).toMatchObject({ status: 'PUBLISHED', issuedAt: args.at });
    const pkg = JSON.parse(args.issue.document) as Record<string, unknown>;
    expect(SandboxModelPackageSchema.safeParse(pkg).success).toBe(true);
    expect(pkg).toMatchObject({ status: 'published', issuedAt: args.at.toISOString() });
    expect(pkg.signature).toMatchObject({ kid: args.issue.kid, jcs_sha256: args.issue.jcsSha256 });
    expect(sandboxModelPackageJcsSha256(pkg)).toBe(args.issue.jcsSha256);

    // Two events in the transaction: the move, holding the package hash
    // (ADR-0023 D7), and the issue itself.
    expect(audit.emitSync.mock.calls.map((c) => [c[0].action, c[1]])).toEqual([
      ['modelcard.status.changed', 'tx'],
      ['modelcard.package.issued', 'tx'],
    ]);
    expect(audit.emitSync.mock.calls[0]?.[0].payload).toMatchObject({
      to: 'PUBLISHED',
      packageProfile: 'aiforgood-sandbox-model-package/0.1',
      packageJcsSha256: args.issue.jcsSha256,
    });
    expect(audit.emitSync.mock.calls[1]?.[0].payload).toMatchObject({
      packageId: 'pkg-1',
      status: 'PUBLISHED',
      jcsSha256: args.issue.jcsSha256,
      kid: args.issue.kid,
      issuedAt: args.at.toISOString(),
    });
  });

  it('moves nothing when the package cannot be rendered', async () => {
    catalog.referenceFacts.mockRejectedValue(new Error('catalogue down'));
    repo.findBySlug.mockResolvedValue(
      dbRow({ status: 'SUBMITTED', ...PACKAGE_FIELDS, datasetRefs: [refRow()] }),
    );

    await expect(publish()).rejects.toThrow('catalogue down');
    expect(repo.moveStatus).not.toHaveBeenCalled();
    expect(audit.emitSync).not.toHaveBeenCalled();
  });

  it('503s and moves nothing when there is no key to sign with', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'SUBMITTED', ...PACKAGE_FIELDS }));
    vi.spyOn(signingKey, 'signJws').mockRejectedValue(
      new ArtefactSigningUnavailableError('no key'),
    );

    await expect(publish()).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(repo.moveStatus).not.toHaveBeenCalled();
  });

  it('409s when someone else moved the card meanwhile', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'SUBMITTED', ...PACKAGE_FIELDS }));
    repo.moveStatus.mockResolvedValueOnce(null);

    await expect(publish()).rejects.toMatchObject({
      message: expect.stringContaining('someone else moved it'),
    });
  });

  it('issues no package for any other move', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'DRAFT' }));

    await service.changeStatus('acme-triage-v1', { status: 'SUBMITTED' }, actor());

    expect(repo.moveStatus.mock.calls[0]?.[0].issue).toBeNull();
    expect(audit.emitSync).toHaveBeenCalledTimes(1);
    expect(audit.emitSync.mock.calls[0]?.[0].payload).not.toHaveProperty('packageJcsSha256');
    expect(evidence.packageEvidenceFor).not.toHaveBeenCalled();
  });
});

describe('PredictionService: withdrawing issues a signed WITHDRAWN package (#586)', () => {
  const withdraw = () =>
    service.changeStatus(
      'acme-triage-v1',
      { status: 'WITHDRAWN' },
      reviewer('evaluation-reviewer'),
    );

  it('re-signs the package issued last, marked withdrawn and dated now, without rendering it again', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'SUBMITTED', ...PACKAGE_FIELDS }));
    await service.changeStatus(
      'acme-triage-v1',
      { status: 'PUBLISHED' },
      reviewer('evaluation-reviewer'),
    );
    const published = JSON.parse(issuedPackages[0]!.document) as Record<string, unknown>;
    repo.findBySlug.mockResolvedValue(
      dbRow({ status: 'PUBLISHED', publishedAt: new Date(published.issuedAt as string) }),
    );
    evidence.packageEvidenceFor.mockClear();
    audit.emitSync.mockClear();

    await withdraw();

    expect(evidence.packageEvidenceFor).not.toHaveBeenCalled();
    const withdrawn = JSON.parse(issuedPackages[1]!.document) as Record<string, unknown>;
    const { signature: _a, status: _b, issuedAt: _c, ...publishedRest } = published;
    const { signature: _d, status: _e, issuedAt: withdrawnAt, ...withdrawnRest } = withdrawn;
    expect(withdrawnRest).toEqual(publishedRest);
    expect(withdrawn.status).toBe('withdrawn');
    expect(withdrawnAt).toBe((repo.moveStatus.mock.calls[1]?.[0].at as Date).toISOString());

    // Signed: a verifier learns it was withdrawn from a document it can trust.
    const verdict = await verifySignedArtefact(withdrawn, {
      keys: await signingKey.publishedKeys(),
    });
    expect(verdict).toMatchObject({ valid: true, revoked: true });
    expect(audit.emitSync.mock.calls.map((c) => c[0].action)).toEqual([
      'modelcard.status.changed',
      'modelcard.package.issued',
    ]);
  });

  it('issues nothing for a card published before packages were issued', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'PUBLISHED', publishedAt: new Date() }));

    await withdraw();

    expect(repo.moveStatus.mock.calls[0]?.[0].issue).toBeNull();
    expect(audit.emitSync).toHaveBeenCalledTimes(1);
  });

  it('withdraws even with no key to sign with, the package left pending', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'SUBMITTED', ...PACKAGE_FIELDS }));
    await service.changeStatus(
      'acme-triage-v1',
      { status: 'PUBLISHED' },
      reviewer('evaluation-reviewer'),
    );
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'PUBLISHED', ...PACKAGE_FIELDS }));
    audit.emitSync.mockClear();
    vi.spyOn(signingKey, 'signJws').mockRejectedValue(
      new ArtefactSigningUnavailableError('no key'),
    );

    const out = await withdraw();

    expect(out.status).toBe('WITHDRAWN');
    expect(repo.moveStatus.mock.calls[1]?.[0].issue).toBeNull();
    expect(issuedPackages).toHaveLength(1);
    expect(audit.emitSync.mock.calls.map((c) => c[0].action)).toEqual(['modelcard.status.changed']);
    expect(audit.emitSync.mock.calls[0]?.[0].payload).toMatchObject({
      to: 'WITHDRAWN',
      packagePending: true,
    });
  });

  it('still refuses a withdrawal on an error that is not the key', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'SUBMITTED', ...PACKAGE_FIELDS }));
    await service.changeStatus(
      'acme-triage-v1',
      { status: 'PUBLISHED' },
      reviewer('evaluation-reviewer'),
    );
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'PUBLISHED', ...PACKAGE_FIELDS }));
    vi.spyOn(signingKey, 'signJws').mockRejectedValue(new Error('bug'));

    await expect(withdraw()).rejects.toThrow('bug');
    expect(repo.moveStatus).toHaveBeenCalledTimes(1);
  });
});

describe('PredictionService.sandboxModelPackage (#586)', () => {
  /** Publish the card through the service, so a package is issued as in production. */
  async function publishedCard(over: Record<string, unknown> = {}) {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'SUBMITTED', ...PACKAGE_FIELDS, ...over }));
    await service.changeStatus(
      'acme-triage-v1',
      { status: 'PUBLISHED' },
      reviewer('evaluation-reviewer'),
    );
    const issuedAt = repo.moveStatus.mock.calls.at(-1)?.[0].at as Date;
    repo.findBySlug.mockResolvedValue(
      dbRow({ status: 'PUBLISHED', publishedAt: issuedAt, ...PACKAGE_FIELDS, ...over }),
    );
    evidence.packageEvidenceFor.mockClear();
    catalog.referenceFacts.mockClear();
    return issuedAt;
  }

  it('serves the package issued at publication, as issued, to anyone', async () => {
    const issuedAt = await publishedCard();

    const out = await service.sandboxModelPackage('acme-triage-v1');

    expect(out.status).toBe('published');
    expect(out.document).toBe(issuedPackages[0]!.document);
    const pkg = JSON.parse(out.document) as Record<string, unknown>;
    expect(pkg).toMatchObject({ status: 'published', issuedAt: issuedAt.toISOString() });
  });

  it('neither renders nor signs on read', async () => {
    await publishedCard();
    const sign = vi.spyOn(signingKey, 'signJws');

    await service.sandboxModelPackage('acme-triage-v1');

    expect(sign).not.toHaveBeenCalled();
    expect(evidence.packageEvidenceFor).not.toHaveBeenCalled();
    expect(catalog.referenceFacts).not.toHaveBeenCalled();
  });

  it('serves a package that verifies with the #630 verifier against the platform JWKS', async () => {
    await publishedCard();

    const pkg = JSON.parse(
      (await service.sandboxModelPackage('acme-triage-v1')).document,
    ) as Record<string, unknown>;
    const jwks = { keys: await signingKey.publishedKeys() };

    expect(await verifySignedArtefact(pkg, jwks)).toMatchObject({
      valid: true,
      revoked: false,
      reasons: [],
    });
    expect(pkg.signature).toMatchObject({ alg: 'ES256', kid: jwks.keys[0]!.kid });
    // A changed member breaks it.
    expect((await verifySignedArtefact({ ...pkg, status: 'withdrawn' }, jwks)).valid).toBe(false);
  });

  it('serves the withdrawn package of a withdrawn card to anyone', async () => {
    await publishedCard();
    await service.changeStatus(
      'acme-triage-v1',
      { status: 'WITHDRAWN' },
      reviewer('evaluation-reviewer'),
    );
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'WITHDRAWN', ...PACKAGE_FIELDS }));

    const out = await service.sandboxModelPackage('acme-triage-v1');

    expect(out.status).toBe('withdrawn');
    expect(out.document).toBe(issuedPackages[1]!.document);
  });

  it('signs a pending WITHDRAWN package on the first read that can, with no actor', async () => {
    await publishedCard();
    const sign = vi
      .spyOn(signingKey, 'signJws')
      .mockRejectedValueOnce(new ArtefactSigningUnavailableError('no key'));
    await service.changeStatus(
      'acme-triage-v1',
      { status: 'WITHDRAWN' },
      reviewer('evaluation-reviewer'),
    );
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'WITHDRAWN', ...PACKAGE_FIELDS }));
    audit.emitSync.mockClear();

    const out = await service.sandboxModelPackage('acme-triage-v1');

    expect(sign).toHaveBeenCalledTimes(2);
    expect(out.status).toBe('withdrawn');
    expect(issuedPackages).toHaveLength(2);
    expect(out.document).toBe(issuedPackages[1]!.document);
    const pkg = JSON.parse(out.document) as Record<string, unknown>;
    expect(
      await verifySignedArtefact(pkg, { keys: await signingKey.publishedKeys() }),
    ).toMatchObject({ valid: true, revoked: true });
    expect(audit.emitSync.mock.calls.map((c) => [c[0].action, c[0].actorUserId, c[1]])).toEqual([
      ['modelcard.package.issued', null, 'tx'],
    ]);

    // Issued once: later reads only serve it.
    await service.sandboxModelPackage('acme-triage-v1');
    expect(sign).toHaveBeenCalledTimes(2);
  });

  it('serves the last package with 410 while the WITHDRAWN one cannot be signed, and backs off', async () => {
    await publishedCard();
    const sign = vi
      .spyOn(signingKey, 'signJws')
      .mockRejectedValue(new ArtefactSigningUnavailableError('no key'));
    await service.changeStatus(
      'acme-triage-v1',
      { status: 'WITHDRAWN' },
      reviewer('evaluation-reviewer'),
    );
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'WITHDRAWN', ...PACKAGE_FIELDS }));
    sign.mockClear();

    const first = await service.sandboxModelPackage('acme-triage-v1');
    const second = await service.sandboxModelPackage('acme-triage-v1');

    expect(first).toEqual({ status: 'withdrawn', document: issuedPackages[0]!.document });
    expect(second.status).toBe('withdrawn');
    // One attempt, then none for a minute: no KMS call per public read.
    expect(sign).toHaveBeenCalledTimes(1);
    expect(repo.issueWithdrawnPackage).not.toHaveBeenCalled();
  });

  it('404s for a card published before packages were issued, saying none was', async () => {
    repo.findBySlug.mockResolvedValue(
      dbRow({ status: 'PUBLISHED', publishedAt: new Date(), ...PACKAGE_FIELDS }),
    );

    const err = await service.sandboxModelPackage('acme-triage-v1').catch((e: unknown) => e);

    expect(err).toBeInstanceOf(NotFoundException);
    expect((err as NotFoundException).getResponse()).toMatchObject({
      reason: 'no-package-issued',
      message: expect.stringContaining('Publishing a new version'),
    });
  });

  it('404s anonymously for a DRAFT card, as for a missing one', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'DRAFT', ...PACKAGE_FIELDS }));

    await expect(service.sandboxModelPackage('acme-triage-v1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    repo.findBySlug.mockResolvedValue(null);
    await expect(service.sandboxModelPackage('nope')).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.latestPackage).not.toHaveBeenCalled();
  });

  it('409s for the submitter of a card not yet published: nothing has been issued', async () => {
    repo.findBySlug.mockResolvedValue(dbRow({ status: 'SUBMITTED', ...PACKAGE_FIELDS }));

    await expect(service.sandboxModelPackage('acme-triage-v1', actor())).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('names only the training datasets an anonymous reader may see', async () => {
    repo.findBySlug.mockResolvedValue(
      dbRow({ status: 'SUBMITTED', ...PACKAGE_FIELDS, datasetRefs: [refRow()] }),
    );

    await service.changeStatus(
      'acme-triage-v1',
      { status: 'PUBLISHED' },
      reviewer('evaluation-reviewer'),
    );

    // No user passed: the catalogue's anonymous rule, whoever publishes.
    // Training datasets' terms come from the version the card pins.
    expect(catalog.referenceFacts).toHaveBeenCalledWith(
      ['idrid-grading'],
      undefined,
      new Map([['idrid-grading', '1.0.0']]),
    );
  });
});

describe('PredictionService: the I/O contract of a task (#586)', () => {
  it('refuses an ioSchema that names an evaluation task that does not exist', async () => {
    repo.findBySlug.mockResolvedValue(null);
    evidence.taskExists.mockResolvedValue(false);

    await expect(
      service.submit(body({ ioSchema: { kind: 'task', taskSlug: 'no-such-task' } }), actor()),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.create).not.toHaveBeenCalled();
  });

  it('stores the package fields as sent', async () => {
    repo.findBySlug.mockResolvedValue(null);
    repo.create.mockResolvedValue(dbRow());

    await service.submit(
      body({
        ...PACKAGE_FIELDS,
        ioSchema: { kind: 'task', taskSlug: 'idrid-dr-grading' },
        runtime: { cpu: 2, memoryMb: 2048, gpu: null },
      }),
      actor(),
    );

    expect(evidence.taskExists).toHaveBeenCalledWith('idrid-dr-grading');
    expect(repo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        ...PACKAGE_FIELDS,
        imageDigest: null,
        ioSchema: { kind: 'task', taskSlug: 'idrid-dr-grading' },
        runtime: { cpu: 2, memoryMb: 2048, gpu: null },
        sbomRef: null,
      }),
    );
  });
});
