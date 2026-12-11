import type { MetadataRoute } from 'next';
import { connection } from 'next/server';
import type {
  ListDatasetsResponse,
  ListModelCardsResponse,
  ListToolsetsResponse,
} from '@oci/shared-types';
import { apiFetch } from '../lib/api';
import { siteUrl } from '../lib/site-url';

/**
 * `/sitemap.xml` — Next.js metadata route. Lists the public surface of
 * the site so Google + Bing can discover what to crawl. Anonymous fetch
 * to the catalog API guarantees we only enumerate PUBLIC + PUBLISHED
 * datasets (the API filters by visibility at source — see
 * `catalog.service.ts::visibilitiesFor`).
 *
 * Pagination: the catalog API caps `limit` at 100 and uses opaque
 * keyset cursors. We loop until `nextCursor` is null. There's a hard
 * page cap to bound runtime — Google rejects sitemaps over 50 000
 * URLs anyway, and we'd want a sitemap-index well before then.
 *
 * Rendered per request (`connection()`), not at build time: every entry
 * starts with the site's own address, which exists only where the image
 * runs (#831). The catalogue reads below keep their own one-hour cache, so
 * a crawler's request does not become a walk of the API each time.
 */

const MAX_PAGES = 500; // 500 × 100 = 50 000 URLs, the sitemap.org limit

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const base = siteUrl();
  const entries: MetadataRoute.Sitemap = [
    { url: `${base}/`, changeFrequency: 'weekly', priority: 1 },
    { url: `${base}/catalog`, changeFrequency: 'daily', priority: 0.9 },
    { url: `${base}/models`, changeFrequency: 'daily', priority: 0.8 },
    { url: `${base}/evaluation`, changeFrequency: 'daily', priority: 0.8 },
    { url: `${base}/verify`, changeFrequency: 'monthly', priority: 0.5 },
  ];

  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const qs = new URLSearchParams({ limit: '100' });
    if (cursor) qs.set('cursor', cursor);

    let response: ListDatasetsResponse | null;
    try {
      response = await apiFetch<ListDatasetsResponse>(`/v2/catalog/datasets?${qs.toString()}`, {
        revalidate: 3600,
      });
    } catch {
      // Don't fail the sitemap if the API is briefly unavailable —
      // Google will just see the static entries and re-fetch later.
      break;
    }
    if (!response) break;

    for (const d of response.items) {
      entries.push({
        url: `${base}/catalog/${d.slug}`,
        lastModified: new Date(d.updatedAt),
        changeFrequency: 'weekly',
        priority: 0.7,
      });
    }

    if (!response.nextCursor) break;
    cursor = response.nextCursor;
  }

  // Published model cards (#591). The list endpoint is PUBLISHED-only and
  // offset-paged, capped at 100 per page.
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    let models: ListModelCardsResponse | null;
    try {
      models = await apiFetch<ListModelCardsResponse>(
        `/v2/prediction/model-cards?limit=100&page=${page}`,
        { revalidate: 3600 },
      );
    } catch {
      break;
    }
    if (!models) break;

    for (const m of models.items) {
      entries.push({
        url: `${base}/models/${m.slug}`,
        lastModified: new Date(m.updatedAt),
        changeFrequency: 'weekly',
        priority: 0.6,
      });
    }

    if (page >= models.totalPages) break;
  }

  // Published toolsets (#840, ADR-0031): PUBLISHED-only, offset-paged.
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    let toolsets: ListToolsetsResponse | null;
    try {
      toolsets = await apiFetch<ListToolsetsResponse>(`/v2/toolsets?limit=100&page=${page}`, {
        revalidate: 3600,
      });
    } catch {
      break;
    }
    if (!toolsets) break;

    for (const toolset of toolsets.items) {
      entries.push({
        url: `${base}/toolsets/${toolset.slug}`,
        lastModified: new Date(toolset.updatedAt),
        changeFrequency: 'weekly',
        priority: 0.5,
      });
    }

    if (page >= toolsets.totalPages) break;
  }

  return entries;
}
