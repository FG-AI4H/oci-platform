import type { ClassMetrics, EvidenceDerivedDiagnostic, TaskKindScores } from '@oci/shared-types';
import type { EvaluationI18n } from './i18n';
import { proportionCell, type MetricCell } from './metrics';

/**
 * A classification result with exactly the classes 0 and 1, read as a
 * diagnostic test (#650): class 1 positive, class 0 negative. Shared by the
 * submission page and the evidence summary so both say the same thing.
 *
 * The counts, rates and Wilson intervals are the API's (`derivedDiagnostic`,
 * recovered exactly from the stored per-class result); nothing is computed
 * here. This only decides whether there is a summary to show and which
 * per-class figure is which diagnostic measure. No JSX, so it runs under
 * Vitest's node environment.
 */

/** The diagnostic measure a per-class figure is, in a two-class 0/1 result. */
export interface TwoClassRole {
  precision: 'positivePredictiveValue' | 'negativePredictiveValue';
  recall: 'sensitivity' | 'specificity';
}

const POSITIVE: TwoClassRole = { precision: 'positivePredictiveValue', recall: 'sensitivity' };
const NEGATIVE: TwoClassRole = { precision: 'negativePredictiveValue', recall: 'specificity' };

/**
 * For each row of a per-class table, which diagnostic measure its precision
 * and recall are. Null unless the table has exactly two rows, labelled 0 and
 * 1: with a third class, or other labels, "positive" is not defined and no
 * row is relabelled.
 */
export function twoClassRoles(
  perClass: readonly Pick<ClassMetrics, 'label'>[],
): ReadonlyMap<number, TwoClassRole> | null {
  const labels = perClass.map((c) => c.label).sort((a, b) => a - b);
  if (labels.length !== 2 || labels[0] !== 0 || labels[1] !== 1) return null;
  return new Map([
    [1, POSITIVE],
    [0, NEGATIVE],
  ]);
}

export type TwoClassDiagnostic = Extract<EvidenceDerivedDiagnostic, { status: 'DERIVED' }>;

/**
 * The summary to show above the per-class table: the API's derived measures,
 * when the result is a classification with exactly the classes 0 and 1 and
 * the counts were recovered. Null otherwise, including when the API could not
 * recover the counts (`NOT_RECOVERABLE`): nothing is approximated.
 */
export function twoClassSummary(
  scores: TaskKindScores | null,
  derived: EvidenceDerivedDiagnostic | null | undefined,
): TwoClassDiagnostic | null {
  if (scores?.kind !== 'CLASSIFICATION') return null;
  if (!twoClassRoles(scores.metrics.perClass)) return null;
  return derived?.status === 'DERIVED' ? derived : null;
}

/**
 * The four cells of the summary, each with its 95% interval and the counts it
 * rests on, named as on a binary-finding task so the two read alike.
 */
export function twoClassSummaryCells(i18n: EvaluationI18n, d: TwoClassDiagnostic): MetricCell[] {
  const { t } = i18n;
  return [
    proportionCell(
      i18n,
      'sensitivity',
      t('metric.binary.sensitivity.label'),
      t('binary.twoClass.sensitivity'),
      true,
      d.sensitivity,
    ),
    proportionCell(
      i18n,
      'specificity',
      t('metric.binary.specificity.label'),
      t('binary.twoClass.specificity'),
      true,
      d.specificity,
    ),
    proportionCell(
      i18n,
      'positivePredictiveValue',
      t('metric.binary.positivePredictiveValue.label'),
      t('binary.twoClass.positivePredictiveValue'),
      true,
      d.positivePredictiveValue,
    ),
    proportionCell(
      i18n,
      'negativePredictiveValue',
      t('metric.binary.negativePredictiveValue.label'),
      t('binary.twoClass.negativePredictiveValue'),
      true,
      d.negativePredictiveValue,
    ),
  ];
}
