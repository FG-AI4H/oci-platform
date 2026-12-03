import { EvaluationSubmissionDetailSchema, type TaskKindScores } from '@oci/shared-types';
import { describe, expect, it, vi } from 'vitest';
import { RecordingAuditEmitter } from '../../test-support/recording-audit-emitter.js';
import { servingVersionStub } from '../../test-support/serving-version-stub.js';
import type { EvalQueueProvider } from './eval-queue.js';
import type { EvaluationRepository } from './evaluation.repository.js';
import { EvaluationService } from './evaluation.service.js';
import { scoreByKind } from './scoring-registry.js';

/**
 * #650 through the service: the submission's own page gets the diagnostic
 * measures of a two-class (0 and 1) classification result, derived exactly as
 * the evidence summary derives them, and nothing for any other result.
 */

const SUBMISSION_ID = '22222222-2222-4222-8222-222222222222';

function service(row: unknown) {
  return new EvaluationService(
    {
      findSubmissionDetail: vi.fn().mockResolvedValue(row),
    } as unknown as EvaluationRepository,
    { missingConfig: () => [] } as unknown as EvalQueueProvider,
    new RecordingAuditEmitter().asEmitter(),
    servingVersionStub().asService(),
  );
}

function rowWith(scores: TaskKindScores | null, taskKind: string, numClasses: number) {
  return {
    id: SUBMISSION_ID,
    methodName: 'm',
    mode: 'PREDICTIONS',
    status: scores ? 'SCORED' : 'PENDING',
    scores,
    subgroupScores: null,
    error: null,
    submittedBy: null,
    createdAt: new Date('2026-12-01T10:00:00Z'),
    retractedAt: null,
    routeVersionRef: null,
    task: {
      slug: 'task',
      name: 'Task',
      datasetSlug: 'ds',
      taskKind,
      numClasses,
      referableThreshold: 1,
      positiveClassName: null,
    },
  };
}

/** 12 present and 28 absent; 9 present found, 3 absent flagged. */
const IDS = Array.from({ length: 40 }, (_, i) => `img${String(i).padStart(2, '0')}`);
const TRUTH = Object.fromEntries(IDS.map((id, i) => [id, i < 12 ? 1 : 0]));
const PREDICTED = Object.fromEntries(
  IDS.map((id, i) => [id, i < 9 ? 1 : i < 12 ? 0 : i < 15 ? 1 : 0]),
);

const score = (
  kind: 'CLASSIFICATION' | 'GRADING',
  truth: Record<string, number>,
  predicted: Record<string, number>,
  numClasses: number,
) =>
  scoreByKind({
    kind,
    groundTruth: truth,
    predictions: predicted,
    config: { numClasses, referableThreshold: 1 },
  }) as TaskKindScores;

describe('getSubmissionDetail — derived diagnostic measures (#650)', () => {
  it('a two-class 0/1 result carries the counts, rates and Wilson intervals', async () => {
    const scores = score('CLASSIFICATION', TRUTH, PREDICTED, 2);
    const detail = await service(rowWith(scores, 'CLASSIFICATION', 2)).getSubmissionDetail(
      'task',
      SUBMISSION_ID,
    );
    expect(detail.derivedDiagnostic).toMatchObject({
      status: 'DERIVED',
      positiveLabel: 1,
      truePositives: 9,
      falseNegatives: 3,
      trueNegatives: 25,
      falsePositives: 3,
      sensitivity: { estimate: 0.75, numerator: 9, denominator: 12 },
      specificity: { numerator: 25, denominator: 28 },
      positivePredictiveValue: { estimate: 0.75, numerator: 9, denominator: 12 },
      negativePredictiveValue: { numerator: 25, denominator: 28 },
    });
    const sensitivity =
      detail.derivedDiagnostic?.status === 'DERIVED' ? detail.derivedDiagnostic.sensitivity : null;
    expect(sensitivity?.lower).toBeLessThan(0.75);
    expect(sensitivity?.upper).toBeGreaterThan(0.75);
    expect(EvaluationSubmissionDetailSchema.safeParse(detail).success).toBe(true);
  });

  it('a result with more than two classes carries none', async () => {
    const truth = Object.fromEntries(IDS.map((id, i) => [id, i % 3]));
    const scores = score('CLASSIFICATION', truth, truth, 3);
    const detail = await service(rowWith(scores, 'CLASSIFICATION', 3)).getSubmissionDetail(
      'task',
      SUBMISSION_ID,
    );
    expect(detail.derivedDiagnostic).toBeNull();
    expect(EvaluationSubmissionDetailSchema.safeParse(detail).success).toBe(true);
  });

  it('a two-row result whose classes are not 0 and 1 carries none', async () => {
    const scores = score('CLASSIFICATION', TRUTH, PREDICTED, 2);
    if (scores.kind !== 'CLASSIFICATION') throw new Error('unexpected kind');
    const relabelled: TaskKindScores = {
      kind: 'CLASSIFICATION',
      metrics: {
        ...scores.metrics,
        perClass: scores.metrics.perClass.map((c) => ({ ...c, label: c.label + 1 })),
      },
    };
    const detail = await service(rowWith(relabelled, 'CLASSIFICATION', 3)).getSubmissionDetail(
      'task',
      SUBMISSION_ID,
    );
    expect(detail.derivedDiagnostic).toBeNull();
  });

  it('a grading result and an unscored submission carry none', async () => {
    const grading = score('GRADING', TRUTH, PREDICTED, 2);
    const graded = await service(rowWith(grading, 'GRADING', 2)).getSubmissionDetail(
      'task',
      SUBMISSION_ID,
    );
    expect(graded.derivedDiagnostic).toBeNull();
    const pending = await service(rowWith(null, 'CLASSIFICATION', 2)).getSubmissionDetail(
      'task',
      SUBMISSION_ID,
    );
    expect(pending.derivedDiagnostic).toBeNull();
  });
});
