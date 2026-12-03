import { describe, expect, it } from 'vitest';
import { toTaskIndex } from './task-index.js';

const task = (slug: string, datasetSlug: string) => ({
  id: '00000000-0000-4000-8000-000000000001',
  slug,
  name: `Task ${slug}`,
  datasetSlug,
  taskKind: 'GRADING' as const,
  submissionCount: 3,
});

describe('toTaskIndex (#860)', () => {
  const index = toTaskIndex(
    [task('dr-grading', 'idrid'), task('ct-finding', 'private-ct')],
    new Set(['idrid']),
    'https://dev.oci.ai4h.net',
  );

  it('lists every task with its Croissant Tasks description and results', () => {
    expect(index).toMatchObject({ '@type': 'ItemList', numberOfItems: 2 });
    expect(index.itemListElement[0]).toMatchObject({
      '@id': 'https://dev.oci.ai4h.net/v2/evaluation/tasks/dr-grading',
      url: 'https://dev.oci.ai4h.net/evaluation/dr-grading',
      additionalType: 'GRADING',
      subjectOf: [
        { url: 'https://dev.oci.ai4h.net/v2/evaluation/tasks/dr-grading/croissant-task.jsonld' },
        { url: 'https://dev.oci.ai4h.net/v2/evaluation/tasks/dr-grading/croissant-results.jsonld' },
      ],
    });
  });

  it('links a public dataset to its Croissant file, and only names one that is not public', () => {
    expect(index.itemListElement[0]?.isBasedOn).toEqual({
      '@type': 'Dataset',
      identifier: 'idrid',
      url: 'https://dev.oci.ai4h.net/v2/catalog/datasets/idrid/croissant',
    });
    expect(index.itemListElement[1]?.isBasedOn).toEqual({
      '@type': 'Dataset',
      identifier: 'private-ct',
    });
  });
});
