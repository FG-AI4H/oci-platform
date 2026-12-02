import type { EvaluationTaskSummary } from '@oci/shared-types';

/**
 * The index of evaluation tasks (#860), next to the dataset index
 * (`/v2/catalog/.well-known/croissant-catalog.json`): what another sandbox or
 * a marketplace collects to know which benchmarks this platform runs, and
 * where each one's Croissant Tasks description is.
 *
 * Built from the public task list, so it discloses nothing that list does
 * not. `publicDatasets` names the datasets an anonymous reader may see: a
 * task always names its dataset, but the link to that dataset's Croissant
 * file is given only when the file is public.
 */
export interface TaskIndex {
  '@context': string;
  '@type': 'ItemList';
  name: string;
  description: string;
  numberOfItems: number;
  itemListElement: Array<{
    '@type': 'Dataset';
    '@id': string;
    name: string;
    url: string;
    additionalType: string;
    /** The Croissant Tasks `TaskProblem` (#803). */
    subjectOf: Array<{
      '@type': 'CreativeWork';
      name: string;
      encodingFormat: string;
      url: string;
    }>;
    isBasedOn: { '@type': 'Dataset'; identifier: string; url?: string };
  }>;
}

export function toTaskIndex(
  tasks: ReadonlyArray<EvaluationTaskSummary>,
  publicDatasets: ReadonlySet<string>,
  baseUrl: string,
): TaskIndex {
  return {
    '@context': 'https://schema.org/',
    '@type': 'ItemList',
    name: 'OCI Platform evaluation tasks',
    description:
      'Public evaluation tasks of the OCI Platform, each with its Croissant Tasks description and its published results.',
    numberOfItems: tasks.length,
    itemListElement: tasks.map((task) => {
      const api = `${baseUrl}/v2/evaluation/tasks/${encodeURIComponent(task.slug)}`;
      return {
        '@type': 'Dataset' as const,
        '@id': api,
        name: task.name,
        url: `${baseUrl}/evaluation/${encodeURIComponent(task.slug)}`,
        additionalType: task.taskKind,
        subjectOf: [
          {
            '@type': 'CreativeWork' as const,
            name: 'Croissant Tasks TaskProblem',
            encodingFormat: 'application/ld+json',
            url: `${api}/croissant-task.jsonld`,
          },
          {
            '@type': 'CreativeWork' as const,
            name: 'Croissant Tasks results',
            encodingFormat: 'application/ld+json',
            url: `${api}/croissant-results.jsonld`,
          },
        ],
        isBasedOn: {
          '@type': 'Dataset' as const,
          identifier: task.datasetSlug,
          ...(publicDatasets.has(task.datasetSlug)
            ? {
                url: `${baseUrl}/v2/catalog/datasets/${encodeURIComponent(task.datasetSlug)}/croissant`,
              }
            : {}),
        },
      };
    }),
  };
}
