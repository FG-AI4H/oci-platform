import type { Distribution } from '@oci/shared-types';

/**
 * Helpers for the "Files" card on the dataset detail page: which
 * distributions the platform actually holds, which ones can be
 * previewed inline, and what a "Download all" would and wouldn't
 * contain.
 *
 * Extracted from the page so the archive's scope — the claim the UI
 * makes about what a researcher is getting — is unit-testable.
 */

/**
 * Platform-hosted distributions get a relative `contentUrl` of
 * `/v2/catalog/datasets/<slug>/distributions/<id>/download` (set by
 * StorageService.completeUpload). Upstream URLs are absolute. The gate
 * is the relative-path discriminator, not a parse — keeps the contract
 * cheap on both halves.
 */
export function isPlatformHosted(contentUrl: string | null): boolean {
  if (!contentUrl) return false;
  return contentUrl.startsWith('/v2/catalog/');
}

/**
 * Whether a distribution can be shown inline. Three conditions, all
 * necessary: the platform holds the bytes (so there's a same-origin,
 * session-authenticated URL to point an `<img>` at), the file isn't
 * individually access-gated (a preview would 403 — and shouldn't be
 * offered), and it declares an image content type. Anything else — CSV,
 * DICOM, NIfTI, ZIP — gets no preview action.
 */
export function isPreviewableImage(d: Distribution): boolean {
  return isPlatformHosted(d.contentUrl) && !d.requiresAccess && d.contentType.startsWith('image/');
}

export interface BulkDownloadSummary {
  /** Rows the archive will contain. */
  includedCount: number;
  /** Rows left out because they need an approved access request. */
  gatedCount: number;
  /** Rows left out because the original publisher holds the bytes. */
  upstreamCount: number;
  totalCount: number;
  /** Sum of declared sizes across the included rows. */
  knownBytes: number;
  /** Included rows whose manifest declares no size. */
  unknownSizeCount: number;
}

/**
 * Mirror of `BulkDownloadService.plan()`'s eligibility rule, computed
 * from the detail response rather than a second API call.
 *
 * The API includes a distribution when it belongs to the latest
 * published version AND `storageBackend=S3` AND `uploadStatus=READY`
 * AND `requiresAccess=false`. `detail.distributions` is already scoped
 * to the latest version (see CatalogRepository.findBySlug), and the
 * relative `/v2/catalog/…` contentUrl is only ever written for a READY
 * S3 row by `StorageService.completeUpload` — so `isPlatformHosted`
 * stands in for the two storage columns, which the API deliberately
 * doesn't expose.
 *
 * The three buckets are mutually exclusive and sum to `totalCount`, so
 * no file is silently dropped from the explanation: access-gated first
 * (that's the reason the requester can act on), then upstream-hosted,
 * then everything left is in the archive.
 */
export function summariseBulkDownload(distributions: Distribution[]): BulkDownloadSummary {
  let includedCount = 0;
  let gatedCount = 0;
  let upstreamCount = 0;
  let knownBytes = 0;
  let unknownSizeCount = 0;

  for (const d of distributions) {
    if (d.requiresAccess) {
      gatedCount += 1;
      continue;
    }
    if (!isPlatformHosted(d.contentUrl)) {
      upstreamCount += 1;
      continue;
    }
    includedCount += 1;
    if (d.contentSizeBytes === null) unknownSizeCount += 1;
    else knownBytes += d.contentSizeBytes;
  }

  return {
    includedCount,
    gatedCount,
    upstreamCount,
    totalCount: distributions.length,
    knownBytes,
    unknownSizeCount,
  };
}

/**
 * Files of the manifest that the Croissant loaders will refuse for want of
 * a checksum (#826): FileObjects with neither `sha256` nor `md5`, not inside
 * an archive (`containedIn`), and not hosted here with a checksum the API
 * adds when it serves the manifest. Returned by name, `@id` when unnamed.
 */
export function filesWithoutChecksum(manifest: unknown, distributions: Distribution[]): string[] {
  if (typeof manifest !== 'object' || manifest === null) return [];
  const m = new Map(Object.entries(manifest));
  const files = [m.get('distribution'), m.get('cr:distribution')].flatMap((v) =>
    Array.isArray(v) ? v : v === undefined ? [] : [v],
  );
  const hashed = new Set(
    distributions.filter((d) => d.contentHash !== null).map((d) => d.croissantId),
  );
  const out: string[] = [];
  for (const raw of files) {
    if (typeof raw !== 'object' || raw === null) continue;
    const f = new Map(Object.entries(raw));
    const types = [f.get('@type')].flat();
    if (!types.some((t) => typeof t === 'string' && /(^|:|\/)FileObject$/.test(t))) continue;
    if (f.get('containedIn') !== undefined || f.get('cr:containedIn') !== undefined) continue;
    if (f.get('sha256') !== undefined || f.get('md5') !== undefined) continue;
    const id = f.get('@id');
    if (typeof id === 'string' && hashed.has(id)) continue;
    const name = f.get('name');
    out.push(typeof name === 'string' ? name : typeof id === 'string' ? id : '?');
  }
  return out;
}

/**
 * How many rows the Files card shows before its "Show all N files"
 * control (#849). A dataset with a few hundred files used to render
 * every row into the HTML and again into the RSC payload.
 */
export const FILES_SHOWN_FIRST = 20;

/**
 * The list is only collapsed when that hides a meaningful number of
 * rows: a button that reveals two more files costs a click and saves
 * nothing.
 */
export const FILES_COLLAPSE_ABOVE = 25;

export function filesCollapsible(total: number): boolean {
  return total > FILES_COLLAPSE_ABOVE;
}

/** Rows on screen for a list of `total` files, collapsed or expanded. */
export function visibleFileCount(total: number, expanded: boolean): number {
  return expanded || !filesCollapsible(total) ? total : FILES_SHOWN_FIRST;
}

/**
 * One row of the Files card, as plain data. The list is a client
 * component (it owns the "Show all" toggle), so the server hands it
 * this compact shape rather than a rendered element tree per row: the
 * element trees, with their class names, were most of the card's
 * weight in the RSC payload.
 */
export interface FileRow {
  id: string;
  /** `filename`, else `croissantId` (a bare UUID for uploads). */
  label: string;
  contentType: string;
  /** Formatted on the server, in the interface language. */
  size: string | null;
  /** First 12 hex digits of the SHA-256, or null. */
  hashPrefix: string | null;
  access: 'gated' | 'hosted' | 'upstream' | 'none';
  /** Upstream URL, only for `access: 'upstream'`. */
  upstreamUrl: string | null;
  previewable: boolean;
}

export function fileRows(
  distributions: Distribution[],
  formatBytes: (bytes: number) => string,
): FileRow[] {
  return distributions.map((d) => {
    const access: FileRow['access'] = d.requiresAccess
      ? 'gated'
      : isPlatformHosted(d.contentUrl)
        ? 'hosted'
        : d.contentUrl
          ? 'upstream'
          : 'none';
    return {
      id: d.id,
      // `filename` is derived server-side from the storage key (or the
      // upstream URL); `croissantId` is a bare UUID for anything
      // uploaded through the platform, so it's the fallback, never the
      // headline.
      label: d.filename ?? d.croissantId,
      contentType: d.contentType,
      size: d.contentSizeBytes !== null ? formatBytes(d.contentSizeBytes) : null,
      hashPrefix: d.contentHash ? d.contentHash.slice(0, 12) : null,
      access,
      upstreamUrl: access === 'upstream' ? d.contentUrl : null,
      previewable: isPreviewableImage(d),
    };
  });
}
