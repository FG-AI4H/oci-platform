import { describe, expect, it } from 'vitest';
import { toCampaignDefinition, type CampaignDefinitionSource } from './campaign-definition.js';

const source = (over: Partial<CampaignDefinitionSource> = {}): CampaignDefinitionSource => ({
  slug: 'chest-ct-nodule',
  name: 'Chest CT: nodule or not',
  description: null,
  status: 'RUNNING',
  taskKind: 'classification',
  createdAt: new Date('2026-11-20T00:00:00.000Z'),
  updatedAt: new Date('2026-11-27T00:00:00.000Z'),
  readersPerItem: 3,
  labels: {
    labels: [
      { value: 'no-nodule', display: 'No nodule' },
      { value: 'nodule', display: 'Nodule' },
    ],
    cannotAssess: true,
    allowComment: false,
  },
  currentInstructionsVersion: 'a1b2c3d4',
  outputLicense: 'CC-BY-4.0',
  dataset: { slug: 'lidc-ct', name: 'LIDC-IDRI chest CT' },
  manifest: { version: '1.0.0', sha256: 'f'.repeat(64) },
  tool: { name: 'Built-in DICOM viewer', vendor: 'OCI', version: '1.0.0' },
  ...over,
});

describe('toCampaignDefinition (#822)', () => {
  const doc = toCampaignDefinition(source(), 'https://dev.oci.ai4h.net');

  it('is a Croissant Tasks TaskProblem with the pinned dataset version as input', () => {
    expect(doc).toMatchObject({
      '@type': 'croissant:TaskProblem',
      '@id': 'https://dev.oci.ai4h.net/v2/annotation/campaigns/chest-ct-nodule/task.jsonld',
      'schema:identifier': 'chest-ct-nodule',
      'croissant:input': {
        'schema:identifier': 'lidc-ct',
        'schema:url': 'https://dev.oci.ai4h.net/v2/catalog/datasets/lidc-ct/croissant',
        'schema:version': '1.0.0',
        'schema:sha256': 'f'.repeat(64),
      },
    });
  });

  it('gives the label set, with "cannot assess", as the output specification', () => {
    const output = doc['croissant:output'] as {
      'croissant:schema': { 'croissant:field': Array<Record<string, unknown>> };
    };
    const label = output['croissant:schema']['croissant:field'][1];
    expect(label?.['schema:name']).toBe('label');
    expect(
      (label?.['schema:enumeration'] as Array<{ 'schema:termCode': string }>).map(
        (t) => t['schema:termCode'],
      ),
    ).toEqual(['no-nodule', 'nodule', 'cannot-assess']);
  });

  it('describes the procedure with the RAI annotation properties', () => {
    expect(doc['rai:annotationsPerItem']).toBe('3');
    expect(doc['rai:dataAnnotationProtocol']).toContain('version a1b2c3d4');
    expect(doc['rai:dataAnnotationPlatform']).toContain('Built-in DICOM viewer 1.0.0');
    expect(doc['rai:dataAnnotationAnalysis']).toContain("Fleiss' kappa");
    expect(doc['rai:dataAnnotationAnalysis']).toContain('arbiter');
  });

  it('says so when there are no instructions, one reader, no pinned version', () => {
    const plain = toCampaignDefinition(
      source({ currentInstructionsVersion: null, readersPerItem: 1, manifest: null, labels: null }),
      'https://dev.oci.ai4h.net',
    );
    expect(plain['rai:dataAnnotationProtocol']).toContain('No written instructions');
    expect(plain['rai:dataAnnotationAnalysis']).toContain('no agreement is measured');
    expect(plain['croissant:input']).not.toHaveProperty('schema:version');
  });

  it('carries no reader identity and no answer', () => {
    const text = JSON.stringify(doc);
    expect(text).not.toMatch(/reader-|pseudonym|submittedBy|annotatorId/i);
  });
});
