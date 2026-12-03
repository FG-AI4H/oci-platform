import type { ModelCardSummary } from '@oci/shared-types';
import { describe, expect, it } from 'vitest';
import { toModelIndex } from './model-index.js';

const card = (slug: string): ModelCardSummary => ({
  id: '00000000-0000-4000-8000-000000000001',
  slug,
  modelClass: 'classical',
  versionMajorMinorPatch: '1.2.0',
  modelDeveloper: 'Example Lab',
  clinicalSummary: null,
  medicalPurpose: 'screening',
  riskTier: 'II',
  generativeAi: false,
  trainingDataJurisdictions: [],
  regulatoryApprovalStatus: null,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-27T00:00:00.000Z',
});

describe('toModelIndex (#860)', () => {
  it('lists each card with its version, class and the public datasets it declares', () => {
    const index = toModelIndex(
      [card('retina-grader'), card('notes-summariser')],
      new Map([['retina-grader', [{ slug: 'idrid', name: 'IDRiD' }]]]),
      'https://dev.oci.ai4h.net',
    );

    expect(index).toMatchObject({ '@type': 'ItemList', numberOfItems: 2 });
    expect(index.itemListElement[0]).toEqual({
      '@type': 'CreativeWork',
      '@id': 'https://dev.oci.ai4h.net/v2/prediction/model-cards/retina-grader',
      name: 'retina-grader',
      url: 'https://dev.oci.ai4h.net/models/retina-grader',
      version: '1.2.0',
      additionalType: 'classical',
      dateModified: '2026-11-27T00:00:00.000Z',
      isBasedOn: [
        {
          '@type': 'Dataset',
          identifier: 'idrid',
          name: 'IDRiD',
          url: 'https://dev.oci.ai4h.net/v2/catalog/datasets/idrid/croissant',
        },
      ],
    });
    expect(index.itemListElement[1]?.isBasedOn).toEqual([]);
  });
});
