import type { ModelCardSummary } from '@oci/shared-types';

/**
 * The index of model cards (#860), next to the dataset index: what another
 * sandbox or a marketplace collects to know which models this platform
 * describes. PUBLISHED cards only, from the public list.
 *
 * `datasets` holds, per card, the declared datasets an anonymous reader may
 * see (#820), with their Croissant file. A dataset the public may not see is
 * left out, as on the public card.
 */
export interface ModelIndex {
  '@context': string;
  '@type': 'ItemList';
  name: string;
  description: string;
  numberOfItems: number;
  itemListElement: Array<{
    '@type': 'CreativeWork';
    '@id': string;
    name: string;
    url: string;
    version: string;
    additionalType: string;
    dateModified: string;
    isBasedOn: Array<{ '@type': 'Dataset'; identifier: string; name: string; url: string }>;
  }>;
}

export function toModelIndex(
  cards: ReadonlyArray<ModelCardSummary>,
  datasets: ReadonlyMap<string, ReadonlyArray<{ slug: string; name: string }>>,
  baseUrl: string,
): ModelIndex {
  return {
    '@context': 'https://schema.org/',
    '@type': 'ItemList',
    name: 'OCI Platform model cards',
    description:
      'Published model cards of the OCI Platform, each with the public datasets it declares.',
    numberOfItems: cards.length,
    itemListElement: cards.map((card) => ({
      '@type': 'CreativeWork' as const,
      '@id': `${baseUrl}/v2/prediction/model-cards/${encodeURIComponent(card.slug)}`,
      name: card.slug,
      url: `${baseUrl}/models/${encodeURIComponent(card.slug)}`,
      version: card.versionMajorMinorPatch,
      additionalType: card.modelClass,
      dateModified: card.updatedAt,
      isBasedOn: (datasets.get(card.slug) ?? []).map((d) => ({
        '@type': 'Dataset' as const,
        identifier: d.slug,
        name: d.name,
        url: `${baseUrl}/v2/catalog/datasets/${encodeURIComponent(d.slug)}/croissant`,
      })),
    })),
  };
}
