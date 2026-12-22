import { UnsignedSandboxModelPackageSchema } from '@oci/shared-types';
import { describe, expect, it } from 'vitest';
import type { DatasetReferenceFacts } from '../../catalog/catalog.service.js';
import type {
  ModelCardPackageEvidence,
  ModelCardPackageResult,
} from '../../evaluation/model-card-evidence.js';
import type { ModelCardWithRefs } from '../prediction.repository.js';
import {
  modelCardPackageGaps,
  renderSandboxModelPackage,
  sandboxModelPackageJcsSha256,
  type SandboxModelPackageInput,
} from './sandbox-model-package.js';

const ORIGIN = 'https://oci.example';
const PUBLISHED_AT = new Date('2026-12-01T09:00:00.000Z');
const DIGEST = `sha256:${'c'.repeat(64)}`;

function refRow(over: Partial<ModelCardWithRefs['datasetRefs'][number]> = {}) {
  return {
    id: '22222222-2222-2222-2222-222222222222',
    modelCardId: '11111111-1111-1111-1111-111111111111',
    position: 0,
    role: 'TRAINING' as const,
    datasetSlug: 'rsna-pneumonia',
    manifestVersion: '1.0.0',
    manifestSha256: 'b'.repeat(64),
    externalUrl: null,
    externalName: null,
    note: null,
    createdAt: new Date('2026-11-27T00:00:00.000Z'),
    ...over,
  };
}

function card(over: Partial<ModelCardWithRefs> = {}): ModelCardWithRefs {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    slug: 'demo-chest-xray-triage',
    submitterUserId: null,
    intendedUse: { v: 1, medicalPurpose: 'triage', riskTier: 'III' },
    modelClass: 'foundation',
    architectureSummary: 'Vision transformer.',
    trainingDataLineage: {},
    parentModelCardId: null,
    versionMajorMinorPatch: '2.0.1',
    changeJustification: null,
    materialChange: false,
    trainingDataJurisdictions: ['US', 'CH', 'US'],
    generativeAi: false,
    lmmSpecificLimitations: null,
    status: 'PUBLISHED',
    modelDeveloper: 'Demo Imaging Inc.',
    developerContact: 'safety@imaging.example',
    clinicalSummary: 'Flags suspected pneumothorax.',
    regulatoryApproval: null,
    knownBiasesOrEthicalConsiderations: null,
    biasMitigationApproaches: null,
    ongoingMaintenance: null,
    securityPosture: null,
    artefactRef: 'https://models.example/chest/2.0.1',
    imageDigest: DIGEST,
    licence: 'Apache-2.0',
    ioSchema: { kind: 'task', taskSlug: 'rsna-pneumonia-detection' },
    runtime: { cpu: 2, memoryMb: 4096, gpu: '1x T4' },
    sbomRef: null,
    publishedAt: PUBLISHED_AT,
    createdAt: new Date('2026-11-01T00:00:00.000Z'),
    updatedAt: PUBLISHED_AT,
    datasetRefs: [refRow()],
    ...over,
  } as ModelCardWithRefs;
}

function result(over: Partial<ModelCardPackageResult> = {}): ModelCardPackageResult {
  return {
    submissionId: '33333333-3333-3333-3333-333333333333',
    taskSlug: 'rsna-pneumonia-detection',
    taskName: 'Pneumonia detection',
    datasetSlug: 'rsna-pneumonia',
    datasetVersion: '1.0.0',
    standing: 'PUBLISHED',
    mode: 'CONTAINER',
    imageDigest: DIGEST,
    routeSlug: 'oci-sealed-scoring',
    routeVersion: '1.0.0',
    metrics: [
      ['balancedAccuracy', 0.81],
      ['sensitivity', 0.9],
      ['auc', null],
    ],
    scoredAt: '2026-11-30T12:00:00.000Z',
    ...over,
  };
}

const RSNA: DatasetReferenceFacts = {
  slug: 'rsna-pneumonia',
  name: 'RSNA Pneumonia Detection',
  modalities: ['DX'],
  formats: ['image/png'],
  licence: 'CC-BY-4.0',
  latestVersion: '1.0.0',
  latestManifestSha256: 'b'.repeat(64),
  crossBorderSharingPermitted: true,
  jurisdictionsEligible: ['US', 'CH'],
  sharingTermsVersion: '1.0.0',
};

function input(over: Partial<SandboxModelPackageInput> = {}): SandboxModelPackageInput {
  const evidence: ModelCardPackageEvidence = {
    results: [result()],
    ranContainer: true,
    containerImageDigests: [DIGEST],
  };
  return {
    card: card(),
    evidence,
    datasets: new Map([[RSNA.slug, RSNA]]),
    origin: ORIGIN,
    status: 'published',
    issuedAt: PUBLISHED_AT,
    ...over,
  };
}

describe('renderSandboxModelPackage (#586)', () => {
  it('renders a package the #630 contract parses', () => {
    const pkg = renderSandboxModelPackage(input());
    const parsed = UnsignedSandboxModelPackageSchema.safeParse(pkg);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(pkg).toMatchObject({
      profile: 'aiforgood-sandbox-model-package/0.1',
      id: `${ORIGIN}/v2/prediction/model-cards/demo-chest-xray-triage/`,
      status: 'published',
      issuedAt: '2026-12-01T09:00:00.000Z',
      model: {
        name: 'demo-chest-xray-triage',
        version: '2.0.1',
        summary: 'Flags suspected pneumothorax.',
        artefactRef: 'https://models.example/chest/2.0.1',
        team: 'Demo Imaging Inc.',
      },
      runtime: { imageDigest: DIGEST, cpu: 2, memoryMb: 4096, gpu: '1x T4', sbomRef: null },
      interfaces: { ioSchemaRef: `${ORIGIN}/evaluation/rsna-pneumonia-detection` },
      rightsAndTrust: {
        licence: 'Apache-2.0',
        provider: 'Demo Imaging Inc.',
        jwks: `${ORIGIN}/.well-known/jwks.json`,
      },
      operations: { deployment: null, monitoring: null },
    });
  });

  it('is deterministic: the same inputs give the same hash, whatever time it is rendered', () => {
    const a = sandboxModelPackageJcsSha256(renderSandboxModelPackage(input()));
    const b = sandboxModelPackageJcsSha256(renderSandboxModelPackage(input()));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).toBe(a);
  });

  it('hashes the package without its signature member', () => {
    const pkg = renderSandboxModelPackage(input());
    const signed = { ...pkg, signature: { alg: 'ES256', kid: 'k', jws: 'a.b.c', jcs_sha256: 'x' } };
    expect(sandboxModelPackageJcsSha256(signed)).toBe(sandboxModelPackageJcsSha256(pkg));
  });

  it('lists published results as assurance and provisional ones apart', () => {
    const pkg = renderSandboxModelPackage(
      input({
        evidence: {
          results: [
            result({
              standing: 'PROVISIONAL',
              submissionId: '44444444-4444-4444-4444-444444444444',
            }),
            result(),
          ],
          ranContainer: true,
          containerImageDigests: [DIGEST],
        },
      }),
    );
    expect(pkg.assurance.results).toHaveLength(1);
    expect(pkg.assurance.results[0]).toMatchObject({
      phase: 'Pneumonia detection',
      datasetSplit: 'rsna-pneumonia@1.0.0',
      phaseSplitId: 'rsna-pneumonia-detection',
      labels: ['balancedAccuracy', 'sensitivity', 'auc'],
      values: { balancedAccuracy: 0.81, sensitivity: 0.9, auc: null },
      submissionId: '33333333-3333-3333-3333-333333333333',
      evaluationRoute: { slug: 'oci-sealed-scoring', version: '1.0.0' },
    });
    expect(pkg.assurance.provisionalResults).toEqual([
      expect.objectContaining({ submissionId: '44444444-4444-4444-4444-444444444444' }),
    ]);
    expect(pkg.assurance.provisional).toBe(true);
    expect(pkg.assurance.route).toBe('oci-sealed');
  });

  it('names the route by what ran: predictions, sealed, or a mix', () => {
    const route = (modes: Array<'CONTAINER' | 'PREDICTIONS'>) =>
      renderSandboxModelPackage(
        input({
          evidence: {
            results: modes.map((mode) => result({ mode })),
            ranContainer: true,
            containerImageDigests: [DIGEST],
          },
        }),
      ).assurance.route;
    expect(route(['PREDICTIONS'])).toBe('oci-predictions');
    expect(route(['CONTAINER', 'CONTAINER'])).toBe('oci-sealed');
    expect(route(['CONTAINER', 'PREDICTIONS'])).toBe('oci');
    expect(route([])).toBe('oci');
  });

  it('takes the challenge from the newest listed result, and points at the card without one', () => {
    const evaluated = renderSandboxModelPackage(input());
    expect(evaluated.model.challenge).toEqual({
      id: 'rsna-pneumonia-detection',
      title: 'Pneumonia detection',
      url: `${ORIGIN}/evaluation/rsna-pneumonia-detection`,
    });
    const none = renderSandboxModelPackage(
      input({ evidence: { results: [], ranContainer: false, containerImageDigests: [] } }),
    );
    expect(none.model.challenge.url).toBe(`${ORIGIN}/models/demo-chest-xray-triage`);
    expect(UnsignedSandboxModelPackageSchema.safeParse(none).success).toBe(true);
  });

  it('pins training datasets: catalogue ones by their index @id, external ones by address', () => {
    const pkg = renderSandboxModelPackage(
      input({
        card: card({
          datasetRefs: [
            refRow(),
            refRow({
              position: 1,
              datasetSlug: null,
              manifestVersion: null,
              manifestSha256: 'd'.repeat(64),
              externalUrl: 'https://data.example/croissant.json',
              externalName: 'External set',
            }),
            refRow({ position: 2, role: 'EVALUATION', datasetSlug: 'other' }),
          ],
        }),
      }),
    );
    expect(pkg.dataAndLineage.trainingDatasets).toEqual([
      {
        '@id': `${ORIGIN}/v2/catalog/datasets/rsna-pneumonia`,
        manifestSha256: 'b'.repeat(64),
        version: '1.0.0',
      },
      { '@id': 'https://data.example/croissant.json', manifestSha256: 'd'.repeat(64) },
    ]);
    expect(pkg.dataAndLineage.evaluationDatasets).toEqual([
      {
        phase: 'Pneumonia detection',
        datasetSplit: 'rsna-pneumonia@1.0.0',
        testAnnotationSha256: null,
      },
    ]);
  });

  it('does not name a catalogue dataset the public may not see, and counts it', () => {
    const pkg = renderSandboxModelPackage(input({ datasets: new Map() }));
    expect(pkg.dataAndLineage.trainingDatasets).toEqual([]);
    expect(pkg.dataAndLineage).toMatchObject({ undisclosedTrainingDatasets: 1 });
    expect(JSON.stringify(pkg)).not.toContain('rsna-pneumonia/');
    expect(pkg.sovereignty).toEqual({ jurisdictions: ['CH', 'US'], transferLimits: null });
  });

  it('derives transfer limits from the training datasets’ cross-border terms', () => {
    const limited = renderSandboxModelPackage(input());
    expect(limited.sovereignty).toMatchObject({
      jurisdictions: ['CH', 'US'],
      transferLimits: 'RSNA Pneumonia Detection: may be shared with CH, US only.',
      derivedFrom: [
        {
          '@id': `${ORIGIN}/v2/catalog/datasets/rsna-pneumonia`,
          version: '1.0.0',
          crossBorderSharingPermitted: true,
          jurisdictionsEligible: ['CH', 'US'],
        },
      ],
    });
    const local = renderSandboxModelPackage(
      input({
        datasets: new Map([[RSNA.slug, { ...RSNA, crossBorderSharingPermitted: false }]]),
      }),
    );
    expect(local.sovereignty.transferLimits).toBe(
      'RSNA Pneumonia Detection: may not be shared outside its source jurisdiction.',
    );
  });

  it('marks a withdrawn card’s package withdrawn, keeping when it was issued', () => {
    const pkg = renderSandboxModelPackage(input({ status: 'withdrawn' }));
    expect(pkg.status).toBe('withdrawn');
    expect(pkg.issuedAt).toBe('2026-12-01T09:00:00.000Z');
  });

  it('points ioSchemaRef at a URL as given, and at the card for an inline schema', () => {
    const url = renderSandboxModelPackage(
      input({ card: card({ ioSchema: { kind: 'url', url: 'https://models.example/io.json' } }) }),
    );
    expect(url.interfaces.ioSchemaRef).toBe('https://models.example/io.json');
    const inline = renderSandboxModelPackage(
      input({ card: card({ ioSchema: { kind: 'json-schema', schema: { type: 'object' } } }) }),
    );
    expect(inline.interfaces.ioSchemaRef).toBe(
      `${ORIGIN}/v2/prediction/model-cards/demo-chest-xray-triage`,
    );
    const none = renderSandboxModelPackage(input({ card: card({ ioSchema: null }) }));
    expect(none.interfaces.ioSchemaRef).toBeNull();
  });
});

describe('modelCardPackageGaps (#586)', () => {
  it('needs an artefact reference and a licence', () => {
    expect(
      modelCardPackageGaps(card({ artefactRef: null, licence: null }), {
        ranContainer: false,
        containerImageDigests: [],
      }),
    ).toEqual(['artefactRef', 'licence']);
  });

  it('needs an image digest only when a linked result ran a container', () => {
    const none = { ranContainer: false, containerImageDigests: [] };
    const ran = { ranContainer: true, containerImageDigests: [DIGEST] };
    expect(modelCardPackageGaps(card({ imageDigest: null }), none)).toEqual([]);
    expect(modelCardPackageGaps(card({ imageDigest: null }), ran)).toEqual(['imageDigest']);
  });

  it('refuses a digest that none of the linked container runs recorded', () => {
    const other = `sha256:${'f'.repeat(64)}`;
    const ran = (digests: string[]) => ({ ranContainer: true, containerImageDigests: digests });
    expect(modelCardPackageGaps(card(), ran([DIGEST]))).toEqual([]);
    expect(modelCardPackageGaps(card(), ran([other, DIGEST]))).toEqual([]);
    expect(modelCardPackageGaps(card(), ran([other]))).toEqual(['imageDigestUnmatched']);
    // A container run that recorded no digest matches nothing.
    expect(modelCardPackageGaps(card(), ran([]))).toEqual(['imageDigestUnmatched']);
    // No container ran: the card's digest is not checked.
    expect(
      modelCardPackageGaps(card(), { ranContainer: false, containerImageDigests: [] }),
    ).toEqual([]);
  });
});
