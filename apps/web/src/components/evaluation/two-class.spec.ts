import type { ClassificationScores, TaskKindScores } from '@oci/shared-types';
import { describe, expect, it } from 'vitest';
import { evaluationI18n } from './i18n.testing';
import {
  twoClassRoles,
  twoClassSummary,
  twoClassSummaryCells,
  type TwoClassDiagnostic,
} from './two-class';

/**
 * #650: a classification result with exactly the classes 0 and 1 gets a
 * sensitivity / specificity summary and per-class rows that say which recall
 * is which; any other result gets neither.
 */

const row = (label: number, precision: number, recall: number, support: number) => ({
  label,
  precision,
  recall,
  f1: precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall),
  support,
});

const classification = (perClass: ClassificationScores['perClass']): TaskKindScores => ({
  kind: 'CLASSIFICATION',
  metrics: {
    accuracy: 0.85,
    balancedAccuracy: 0.8214,
    macroF1: 0.8125,
    microF1: 0.85,
    perClass,
    coverage: 1,
  },
});

/** 12 present, 28 absent; 9 present found, 3 absent flagged. */
const TWO_CLASS = classification([row(0, 0.8929, 0.8929, 28), row(1, 0.75, 0.75, 12)]);

const DERIVED: TwoClassDiagnostic = {
  status: 'DERIVED',
  positiveLabel: 1,
  truePositives: 9,
  falsePositives: 3,
  trueNegatives: 25,
  falseNegatives: 3,
  sensitivity: { estimate: 0.75, lower: 0.4677, upper: 0.9111, numerator: 9, denominator: 12 },
  specificity: { estimate: 0.8929, lower: 0.7281, upper: 0.9629, numerator: 25, denominator: 28 },
  positivePredictiveValue: {
    estimate: 0.75,
    lower: 0.4677,
    upper: 0.9111,
    numerator: 9,
    denominator: 12,
  },
  negativePredictiveValue: {
    estimate: 0.8929,
    lower: 0.7281,
    upper: 0.9629,
    numerator: 25,
    denominator: 28,
  },
};

describe('twoClassRoles', () => {
  it('two classes 0 and 1: recall of 1 is sensitivity, of 0 specificity; precision PPV and NPV', () => {
    const roles = twoClassRoles([{ label: 0 }, { label: 1 }]);
    expect(roles?.get(1)).toStrictEqual({
      precision: 'positivePredictiveValue',
      recall: 'sensitivity',
    });
    expect(roles?.get(0)).toStrictEqual({
      precision: 'negativePredictiveValue',
      recall: 'specificity',
    });
  });

  it('does not depend on the order of the rows', () => {
    expect(twoClassRoles([{ label: 1 }, { label: 0 }])?.get(1)?.recall).toBe('sensitivity');
  });

  it('more than two classes: no roles', () => {
    expect(twoClassRoles([{ label: 0 }, { label: 1 }, { label: 2 }])).toBeNull();
  });

  it('two classes with labels other than 0 and 1: no roles', () => {
    expect(twoClassRoles([{ label: 1 }, { label: 2 }])).toBeNull();
    expect(twoClassRoles([{ label: 0 }, { label: 0 }])).toBeNull();
  });

  it('a single class: no roles', () => {
    expect(twoClassRoles([{ label: 1 }])).toBeNull();
  });
});

describe('twoClassSummary', () => {
  it('two classes 0 and 1 with recovered counts: the API’s derived measures', () => {
    expect(twoClassSummary(TWO_CLASS, DERIVED)).toBe(DERIVED);
  });

  it('more than two classes: no block, whatever the API sent', () => {
    const three = classification([row(0, 1, 1, 10), row(1, 1, 1, 10), row(2, 1, 1, 10)]);
    expect(twoClassSummary(three, DERIVED)).toBeNull();
  });

  it('unknown labels: no block', () => {
    const odd = classification([row(1, 0.75, 0.75, 12), row(2, 0.8929, 0.8929, 28)]);
    expect(twoClassSummary(odd, DERIVED)).toBeNull();
  });

  it('counts not recoverable, or none sent: no block, nothing approximated', () => {
    expect(twoClassSummary(TWO_CLASS, { status: 'NOT_RECOVERABLE' })).toBeNull();
    expect(twoClassSummary(TWO_CLASS, null)).toBeNull();
    expect(twoClassSummary(TWO_CLASS, undefined)).toBeNull();
  });

  it('not a classification result, or unscored: no block', () => {
    expect(twoClassSummary(null, DERIVED)).toBeNull();
    const grading: TaskKindScores = {
      kind: 'GRADING',
      metrics: {
        qwk: 0.5,
        accuracy: 0.8,
        referableSensitivity: 0.75,
        referableSpecificity: 0.9,
        coverage: 1,
      },
    };
    expect(twoClassSummary(grading, DERIVED)).toBeNull();
  });
});

describe('twoClassSummaryCells', () => {
  const d = DERIVED;

  it('English: Sensitivity, Specificity, PPV, NPV, each with its interval and counts', () => {
    const cells = twoClassSummaryCells(evaluationI18n('en'), d);
    expect(cells.map((c) => c.label)).toStrictEqual([
      'Sensitivity',
      'Specificity',
      'Positive predictive value',
      'Negative predictive value',
    ]);
    expect(cells[0]).toMatchObject({
      value: '75%',
      interval: { text: '95% CI 46.8% to 91.1%' },
      basis: '9 of 12',
    });
    expect(cells[1]).toMatchObject({ value: '89.3%', basis: '25 of 28' });
    expect(cells[0]?.explanation).toMatch(/^The recall of class 1/);
    expect(cells[1]?.explanation).toMatch(/^The recall of class 0/);
  });

  it('French: Sensibilité, Spécificité, VPP, VPN, with French typography', () => {
    const cells = twoClassSummaryCells(evaluationI18n('fr'), d);
    expect(cells.map((c) => c.label)).toStrictEqual([
      'Sensibilité',
      'Spécificité',
      'Valeur prédictive positive (VPP)',
      'Valeur prédictive négative (VPN)',
    ]);
    expect(cells[0]?.basis).toBe('9 sur 12');
    expect(cells[0]?.explanation).toBe(
      'Le rappel de la classe 1 : parmi les éléments positifs (classe 1), la part à laquelle ce fichier a donné l’étiquette 1.',
    );
    expect(cells[0]?.interval?.text).toBe('IC 95\u202f%\u00a0: 46,8\u202f% à 91,1\u202f%');
  });

  it('a rate with an empty denominator says not estimable, never 0%', () => {
    const cells = twoClassSummaryCells(evaluationI18n('en'), { ...d, sensitivity: null });
    expect(cells[0]).toMatchObject({ value: null, absent: { label: 'Not estimable' } });
  });
});
