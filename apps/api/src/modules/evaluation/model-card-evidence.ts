import {
  RETRACTING_REVIEW_STATUSES,
  type SubmissionMode,
  type ModelFactsPerformanceEntry,
  type ModelFactsStanding,
} from '@oci/shared-types';
import type { DatasetVersionRow, LinkedSubmissionRow } from './evaluation.repository.js';
import { parseScores } from './evaluation.service.js';
import { attributionFor } from './route-registry.js';
import { isScorableTaskKind, primaryMetricLabelOf, primaryMetricOf } from './scoring-registry.js';

/**
 * Validation evidence for a model card (#587): the results of the submissions
 * linked to it, as Model Facts performance rows.
 *
 * Pure. Where a result stands is decided by `attributionFor`, the one rule that
 * decides publication everywhere else (the task page, the submission page):
 *
 *   - APPROVED route version, not retracted -> `PUBLISHED`;
 *   - DECLARED or UNDER_REVIEW route version -> `PROVISIONAL`;
 *   - no route version at all (LEGACY) -> `NOT_ATTRIBUTED`. Only results
 *     scored before every submission was pinned to a version (#583) are here.
 *     They are listed, labelled, and never published: backfilling a route
 *     would assert a review that never happened;
 *   - REJECTED or WITHDRAWN route version, or a stamped `retractedAt` ->
 *     retracted: not listed, only counted, so the label can say so.
 *
 * A result whose primary metric is not estimable (balanced accuracy on a split
 * with no positive or no negative case) has no number to show and is counted
 * the same way, rather than printed as 0.
 */
export interface ModelCardPerformance {
  /** Every listable result, newest first, each with its `standing`. */
  entries: ModelFactsPerformanceEntry[];
  /** Linked results retracted because their route version was rejected or withdrawn. */
  retracted: number;
  /** Linked results with no estimable primary metric. */
  notEstimable: number;
}

export function modelCardPerformance(
  rows: ReadonlyArray<LinkedSubmissionRow>,
  datasetVersions: ReadonlyArray<DatasetVersionRow>,
): ModelCardPerformance {
  const entries: ModelFactsPerformanceEntry[] = [];
  let retracted = 0;
  let notEstimable = 0;

  for (const row of rows) {
    const scores = parseScores(row.scores);
    if (!scores || !isScorableTaskKind(scores.kind)) {
      notEstimable += 1;
      continue;
    }

    const standing = standingOf(row);
    if (standing === 'RETRACTED') {
      retracted += 1;
      continue;
    }

    const value = primaryMetricOf(scores);
    if (!Number.isFinite(value)) {
      notEstimable += 1;
      continue;
    }

    const evaluatedAt = row.resultReceivedAt ?? row.createdAt;
    const route = row.routeVersionRef;
    entries.push({
      submissionId: row.id,
      taskSlug: row.task.slug,
      taskName: row.task.name,
      taskKind: row.task.taskKind,
      primaryMetricLabel: primaryMetricLabelOf(scores.kind),
      primaryMetricValue: value,
      coverage: scores.metrics.coverage,
      datasetSlug: row.task.datasetSlug,
      datasetVersion: datasetVersionAt(datasetVersions, row.task.datasetSlug, evaluatedAt),
      routeSlug: route?.route.slug ?? null,
      routeVersion: route?.version ?? null,
      routeReviewStatus: route?.reviewStatus ?? null,
      standing,
      evaluatedAt: evaluatedAt.toISOString(),
    });
  }

  return { entries, retracted, notEstimable };
}

/** Where one linked result stands. Only ever called on a row that has scores. */
export function standingOf(row: LinkedSubmissionRow): ModelFactsStanding | 'RETRACTED' {
  const attribution = attributionFor(row);
  if (!attribution || attribution.kind === 'LEGACY') return 'NOT_ATTRIBUTED';
  if (
    attribution.retractedAt !== null ||
    RETRACTING_REVIEW_STATUSES.includes(attribution.reviewStatus)
  ) {
    return 'RETRACTED';
  }
  return attribution.published ? 'PUBLISHED' : 'PROVISIONAL';
}

/**
 * The version of `datasetSlug` most recently published at or before `at`, or
 * null when the catalogue has none then. `versions` may hold any datasets in any
 * order.
 */
export function datasetVersionAt(
  versions: ReadonlyArray<DatasetVersionRow>,
  datasetSlug: string,
  at: Date,
): string | null {
  let best: DatasetVersionRow | null = null;
  for (const v of versions) {
    if (v.datasetSlug !== datasetSlug || v.publishedAt.getTime() > at.getTime()) continue;
    if (!best || v.publishedAt.getTime() > best.publishedAt.getTime()) best = v;
  }
  return best?.version ?? null;
}

/**
 * One linked result as the Sandbox model package lists it (#586): every
 * scalar metric rather than the headline one, and what ran (mode, digest).
 */
export interface ModelCardPackageResult {
  submissionId: string;
  taskSlug: string;
  taskName: string;
  datasetSlug: string;
  datasetVersion: string | null;
  /** `PUBLISHED` results are the package's assurance; `PROVISIONAL` ones are listed apart. */
  standing: 'PUBLISHED' | 'PROVISIONAL';
  mode: SubmissionMode;
  imageDigest: string | null;
  routeSlug: string | null;
  routeVersion: string | null;
  /** Scalar metrics, the task kind's primary metric first; a value that is not finite is null. */
  metrics: ReadonlyArray<readonly [string, number | null]>;
  scoredAt: string;
}

export interface ModelCardPackageEvidence {
  /** Newest first. Retracted, not-attributed and not-estimable results are left out, as on the label. */
  results: ModelCardPackageResult[];
  /** Whether any scored submission linked to the card ran a container, listed or not. */
  ranContainer: boolean;
  /**
   * The image digests those container runs recorded, distinct, in the order
   * met. Publishing refuses a card whose own digest is none of them.
   */
  containerImageDigests: string[];
}

/**
 * The linked results the Sandbox model package lists (#586, ADR-0023 D3).
 * Where each stands is `standingOf`, the rule the Model Facts label uses, so
 * the package and the label never disagree on what is published.
 */
export function modelCardPackageEvidence(
  rows: ReadonlyArray<LinkedSubmissionRow>,
  datasetVersions: ReadonlyArray<DatasetVersionRow>,
): ModelCardPackageEvidence {
  const results: ModelCardPackageResult[] = [];
  for (const row of rows) {
    const scores = parseScores(row.scores);
    if (!scores || !isScorableTaskKind(scores.kind)) continue;
    const standing = standingOf(row);
    if (standing !== 'PUBLISHED' && standing !== 'PROVISIONAL') continue;
    if (!Number.isFinite(primaryMetricOf(scores))) continue;

    const scoredAt = row.resultReceivedAt ?? row.createdAt;
    const route = row.routeVersionRef;
    results.push({
      submissionId: row.id,
      taskSlug: row.task.slug,
      taskName: row.task.name,
      datasetSlug: row.task.datasetSlug,
      datasetVersion: datasetVersionAt(datasetVersions, row.task.datasetSlug, scoredAt),
      standing,
      mode: row.mode,
      imageDigest: row.imageDigest,
      routeSlug: route?.route.slug ?? null,
      routeVersion: route?.version ?? null,
      metrics: scalarMetrics(scores.metrics as Record<string, unknown>, primaryMetricKey(scores)),
      scoredAt: scoredAt.toISOString(),
    });
  }
  const containers = rows.filter((r) => r.mode === 'CONTAINER');
  return {
    results,
    ranContainer: containers.length > 0,
    containerImageDigests: [
      ...new Set(containers.flatMap((r) => (r.imageDigest ? [r.imageDigest] : []))),
    ],
  };
}

/** The metrics key whose value `primaryMetricOf` returns, found by value. */
function primaryMetricKey(scores: NonNullable<ReturnType<typeof parseScores>>): string | null {
  const primary = primaryMetricOf(scores);
  for (const [key, value] of Object.entries(scores.metrics as Record<string, unknown>)) {
    if (value === primary) return key;
  }
  return null;
}

/** Numeric metrics only (per-class tables and the like are left out), the primary first. */
function scalarMetrics(
  metrics: Record<string, unknown>,
  primaryKey: string | null,
): Array<readonly [string, number | null]> {
  const out: Array<readonly [string, number | null]> = [];
  for (const [key, value] of Object.entries(metrics)) {
    if (typeof value !== 'number') continue;
    const entry = [key, Number.isFinite(value) ? value : null] as const;
    if (key === primaryKey) out.unshift(entry);
    else out.push(entry);
  }
  return out;
}
