import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '@oci/database';
import {
  EvaluationTaskDetailSchema,
  SealedRunMessageSchema,
  TaskKindScoresSchema,
  type CreateEvaluationTaskRequest,
  type SubmitContainerRequest,
} from '@oci/shared-types';
import type { CognitoAccessTokenPayload } from 'aws-jwt-verify/jwt-model';
import { canonicalSha256 } from '@oci/audit';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isFlatPayload,
  RecordingAuditEmitter,
} from '../../test-support/recording-audit-emitter.js';
import { SERVING_VERSIONS, servingVersionStub } from '../../test-support/serving-version-stub.js';
import { cognitoSubAsUuid } from '../../auth/cognito-sub.js';
import type { EvalQueueProvider } from './eval-queue.js';
import type { EvaluationRepository } from './evaluation.repository.js';
import { EvaluationService } from './evaluation.service.js';
import { scoreSubmission } from './scoring.js';

const TASK_ID = '11111111-1111-4111-8111-111111111111';
const SUBMISSION_ID = '22222222-2222-4222-8222-222222222222';
const DIGEST = `sha256:${'a'.repeat(64)}`;
const IMAGE_REF = `601883093460.dkr.ecr.eu-central-1.amazonaws.com/participant/model@${DIGEST}`;

/** The task's HIDDEN ground truth. Must never appear in a response. */
const GROUND_TRUTH = { idrid_01: 0, idrid_02: 1, idrid_03: 3, idrid_04: 4 };

function containerBody(over: Partial<SubmitContainerRequest> = {}): SubmitContainerRequest {
  return {
    methodName: 'acme-dr-grader',
    mode: 'CONTAINER',
    intent: 'SCORED',
    imageRef: IMAGE_REF,
    imageDigest: DIGEST,
    ...over,
  };
}

/**
 * WP6: a SCORED submission must be attributed to an identified participant —
 * an anonymous quota is not a quota. These legacy tests assert scoring
 * behaviour, so they submit as an identified participant.
 */
const PARTICIPANT = { sub: 'participant-sub' } as unknown as CognitoAccessTokenPayload;

interface RepoMock {
  findScoringContext: ReturnType<typeof vi.fn>;
  countScoredSubmissionsForParticipant: ReturnType<typeof vi.fn>;
  findTaskRefBySlug: ReturnType<typeof vi.fn>;
  findBySlugWithSubmissions: ReturnType<typeof vi.fn>;
  createSubmission: ReturnType<typeof vi.fn>;
  createContainerSubmission: ReturnType<typeof vi.fn>;
  applyResult: ReturnType<typeof vi.fn>;
  createTask: ReturnType<typeof vi.fn>;
  findTaskItemIds: ReturnType<typeof vi.fn>;
  findPublishedModelCardsForSubmissions: ReturnType<typeof vi.fn>;
}

interface QueueMock {
  missingConfig: ReturnType<typeof vi.fn>;
  callbackUrlFor: ReturnType<typeof vi.fn>;
  publish: ReturnType<typeof vi.fn>;
  runTimeoutSec: number;
}

let repo: RepoMock;
let queue: QueueMock;
let audit: RecordingAuditEmitter;
let routes: ReturnType<typeof servingVersionStub>;
let service: EvaluationService;

beforeEach(() => {
  repo = {
    findScoringContext: vi.fn(),
    // WP6: scored submissions are quota-counted per participant. Default to an
    // unused quota so the pre-WP6 behavioural assertions below stay the subject.
    countScoredSubmissionsForParticipant: vi.fn().mockResolvedValue(0),
    findTaskRefBySlug: vi.fn(),
    findBySlugWithSubmissions: vi.fn(),
    createSubmission: vi.fn(),
    createContainerSubmission: vi.fn(),
    applyResult: vi.fn().mockResolvedValue(1),
    createTask: vi.fn().mockResolvedValue({ id: TASK_ID, slug: 'new-task' }),
    findTaskItemIds: vi.fn(),
    findPublishedModelCardsForSubmissions: vi.fn().mockResolvedValue([]),
  };
  queue = {
    missingConfig: vi.fn().mockReturnValue([]),
    callbackUrlFor: vi
      .fn()
      .mockImplementation((id: string) => `https://dev.oci.ai4h.net/v2/submissions/${id}/result`),
    publish: vi.fn().mockResolvedValue(undefined),
    runTimeoutSec: 1800,
  };
  audit = new RecordingAuditEmitter();
  // The version each mode is pinned to (#583): the seeded reference version,
  // DECLARED, since nothing self-approves.
  routes = servingVersionStub();
  service = new EvaluationService(
    repo as unknown as EvaluationRepository,
    queue as unknown as EvalQueueProvider,
    audit.asEmitter(),
    routes.asService(),
  );
});

// ---------------------------------------------------------------------------
// WP10 / ADR-0020: the service dispatches on the TASK's scoring family, so a
// nominal task is scored with nominal metrics rather than ordinal-agreement
// ones. Without this the whole registry is unreachable — a CLASSIFICATION task
// would silently be scored as if its labels were a severity scale.
// ---------------------------------------------------------------------------

describe('EvaluationService.submitPredictions — CLASSIFICATION dispatch', () => {
  // Three nominal classes, four items. Predictions get item 3 wrong.
  const NOMINAL_GT = { s1: 0, s2: 1, s3: 2, s4: 1 };

  beforeEach(() => {
    repo.findScoringContext.mockResolvedValue({
      id: TASK_ID,
      taskKind: 'CLASSIFICATION' as const,
      numClasses: 3,
      referableThreshold: 2,
      groundTruth: NOMINAL_GT,
      subgroups: null,
    });
    repo.createSubmission.mockResolvedValue({ id: SUBMISSION_ID });
  });

  it('returns CLASSIFICATION metrics, not the ordinal set', async () => {
    const out = await service.submitPredictions(
      'nominal-task',
      {
        methodName: 'nominal-baseline',
        intent: 'SCORED',
        predictions: [
          { imageId: 's1', grade: 0 },
          { imageId: 's2', grade: 1 },
          { imageId: 's3', grade: 0 },
          { imageId: 's4', grade: 1 },
        ],
      },
      PARTICIPANT,
    );

    expect(out.scores.kind).toBe('CLASSIFICATION');
    if (out.scores.kind !== 'CLASSIFICATION') throw new Error('wrong kind');

    // 3 of 4 correct; s3 (true 2) predicted 0.
    expect(out.scores.metrics.accuracy).toBeCloseTo(0.75, 4);
    expect(out.scores.metrics.perClass).toHaveLength(3);
    // No ordinal agreement metric exists on this shape at all.
    expect('qwk' in out.scores.metrics).toBe(false);
    expect(repo.createSubmission).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'SCORED', error: null }),
    );
  });

  it('persists the scores envelope, not bare metrics', async () => {
    await service.submitPredictions(
      'nominal-task',
      {
        methodName: 'nominal-baseline',
        intent: 'SCORED',
        predictions: [{ imageId: 's1', grade: 0 }],
      },
      PARTICIPANT,
    );

    const persisted = repo.createSubmission.mock.calls[0]?.[0] as { scores?: { kind?: string } };
    // The kind must reach the database: a stored metric set that does not say
    // which family produced it cannot be rendered or compared later.
    expect(persisted.scores?.kind).toBe('CLASSIFICATION');
  });

  it('fails the submission when a label is outside the task class range', async () => {
    // numClasses = 3, so grade 7 is not a class this task has.
    const out = await service
      .submitPredictions(
        'nominal-task',
        {
          methodName: 'nominal-baseline',
          intent: 'SCORED',
          predictions: [{ imageId: 's1', grade: 7 }],
        },
        PARTICIPANT,
      )
      .catch((err: unknown) => err);

    // Same contract as the grading path: a bad label is a FAILED submission
    // plus a 4xx, never a partially-scored row.
    expect(out).toBeInstanceOf(BadRequestException);
    expect(repo.createSubmission).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'FAILED', scores: null }),
    );
  });
});

// ---------------------------------------------------------------------------
// #650: a BINARY_DIAGNOSTIC task takes an optional score per row; every other
// kind refuses one. The refusal happens before scoring, so it is a FAILED row
// that costs no quota — the same path as a duplicate identifier.
// ---------------------------------------------------------------------------

describe('EvaluationService.submitPredictions — BINARY_DIAGNOSTIC and scores', () => {
  const BINARY_GT = { a: 1, b: 1, c: 0, d: 0 };
  const binaryContext = {
    id: TASK_ID,
    taskKind: 'BINARY_DIAGNOSTIC' as const,
    numClasses: 2,
    referableThreshold: 1,
    groundTruth: BINARY_GT,
    subgroups: null,
  };

  beforeEach(() => {
    repo.createSubmission.mockResolvedValue({ id: SUBMISSION_ID });
  });

  it('scores labels with intervals, and AUC when every row has a score', async () => {
    repo.findScoringContext.mockResolvedValue(binaryContext);
    const out = await service.submitPredictions(
      'binary-task',
      {
        methodName: 'binary-baseline',
        intent: 'SCORED',
        predictions: [
          { imageId: 'a', grade: 1, score: 0.9 },
          { imageId: 'b', grade: 0, score: 0.4 },
          { imageId: 'c', grade: 0, score: 0.3 },
          { imageId: 'd', grade: 0, score: 0.1 },
        ],
      },
      PARTICIPANT,
    );
    if (out.scores.kind !== 'BINARY_DIAGNOSTIC') throw new Error('wrong kind');
    const m = out.scores.metrics;
    expect(m.sensitivity).toMatchObject({ estimate: 0.5, numerator: 1, denominator: 2 });
    expect(m.specificity).toMatchObject({ estimate: 1, numerator: 2, denominator: 2 });
    expect(m.auc?.estimate).toBe(1);
    // The response is exactly what the shared schema describes.
    expect(TaskKindScoresSchema.safeParse(out.scores).success).toBe(true);
  });

  it('reports no AUC when one row has no score', async () => {
    repo.findScoringContext.mockResolvedValue(binaryContext);
    const out = await service.submitPredictions(
      'binary-task',
      {
        methodName: 'binary-baseline',
        intent: 'SCORED',
        predictions: [
          { imageId: 'a', grade: 1, score: 0.9 },
          { imageId: 'b', grade: 0 },
          { imageId: 'c', grade: 0, score: 0.3 },
          { imageId: 'd', grade: 0, score: 0.1 },
        ],
      },
      PARTICIPANT,
    );
    if (out.scores.kind !== 'BINARY_DIAGNOSTIC') throw new Error('wrong kind');
    expect(out.scores.metrics.auc).toBeNull();
    expect(out.scores.metrics.sensitivity).not.toBeNull();
  });

  it('refuses a score on a CLASSIFICATION task: FAILED, 400, before scoring', async () => {
    repo.findScoringContext.mockResolvedValue({ ...binaryContext, taskKind: 'CLASSIFICATION' });
    const out = await service
      .submitPredictions(
        'nominal-task',
        {
          methodName: 'nominal-baseline',
          intent: 'SCORED',
          predictions: [{ imageId: 'a', grade: 1, score: 0.7 }],
        },
        PARTICIPANT,
      )
      .catch((err: unknown) => err);
    expect(out).toBeInstanceOf(BadRequestException);
    expect(repo.createSubmission).toHaveBeenCalledTimes(1);
    expect(repo.createSubmission).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'FAILED',
        scores: null,
        error: expect.stringContaining('takes one label per item and no score'),
      }),
    );
  });

  it('refuses a label of 2 on a binary task', async () => {
    repo.findScoringContext.mockResolvedValue(binaryContext);
    const out = await service
      .submitPredictions(
        'binary-task',
        {
          methodName: 'binary-baseline',
          intent: 'SCORED',
          predictions: [{ imageId: 'a', grade: 2 }],
        },
        PARTICIPANT,
      )
      .catch((err: unknown) => err);
    expect(out).toBeInstanceOf(BadRequestException);
    expect(repo.createSubmission).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'FAILED', error: expect.stringContaining('expected 0') }),
    );
  });
});

// ---------------------------------------------------------------------------
// Mode 1 regression. This path is live on dev; it must behave exactly as it
// did before the CONTAINER branch was added.
// ---------------------------------------------------------------------------

describe('EvaluationService.submitPredictions (Mode 1 — unchanged)', () => {
  beforeEach(() => {
    repo.findScoringContext.mockResolvedValue({
      id: TASK_ID,
      taskKind: 'GRADING' as const,
      numClasses: 5,
      referableThreshold: 2,
      groundTruth: GROUND_TRUTH,
      subgroups: null,
    });
    repo.createSubmission.mockResolvedValue({ id: SUBMISSION_ID });
  });

  it('scores in-process against the hidden ground truth and persists SCORED', async () => {
    const out = await service.submitPredictions(
      'idrid-grading-demo',
      {
        methodName: 'baseline',
        intent: 'SCORED',
        predictions: [
          { imageId: 'idrid_01', grade: 0 },
          { imageId: 'idrid_02', grade: 1 },
          { imageId: 'idrid_03', grade: 3 },
          { imageId: 'idrid_04', grade: 4 },
        ],
      },
      PARTICIPANT,
    );

    const expected = scoreSubmission({
      groundTruth: GROUND_TRUTH,
      predictions: { idrid_01: 0, idrid_02: 1, idrid_03: 3, idrid_04: 4 },
      numClasses: 5,
      referableThreshold: 2,
    });

    // The registry wraps the same GRADING numbers in the ADR-0020 envelope;
    // `expected` is still computed by the ADR-0017 scorer directly, so this
    // also asserts the delegation produces identical metrics.
    expect(out).toEqual({ id: SUBMISSION_ID, scores: { kind: 'GRADING', metrics: expected } });
    expect(repo.createSubmission).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: TASK_ID, status: 'SCORED', error: null }),
    );
    // Mode 1 never enqueues.
    expect(queue.publish).not.toHaveBeenCalled();
  });

  const GRADING_BODY = {
    methodName: 'baseline',
    intent: 'SCORED' as const,
    predictions: [
      { imageId: 'idrid_01', grade: 0 },
      { imageId: 'idrid_02', grade: 1 },
      { imageId: 'idrid_03', grade: 3 },
      { imageId: 'idrid_04', grade: 4 },
    ],
  };

  it('pins a direct participant submission to the version that serves predictions (#583)', async () => {
    await service.submitPredictions('idrid-grading-demo', GRADING_BODY, PARTICIPANT);

    expect(routes.resolveServingVersion).toHaveBeenCalledWith('PREDICTIONS');
    expect(repo.createSubmission).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'SCORED',
        routeId: SERVING_VERSIONS.PREDICTIONS.routeId,
        routeVersion: '1.0.0',
        routeVersionId: SERVING_VERSIONS.PREDICTIONS.versionId,
        externalSubmissionId: null,
        externalChallengeId: null,
      }),
    );
    // The audit trail records the same version.
    expect(audit.only('evaluation.submitted').payload).toMatchObject({
      routeId: SERVING_VERSIONS.PREDICTIONS.routeId,
      routeVersion: '1.0.0',
      routeVersionId: SERVING_VERSIONS.PREDICTIONS.versionId,
    });
  });

  it('pins a file refused on its format too, so the failure names the version it was sent to', async () => {
    await expect(
      service.submitPredictions(
        'idrid-grading-demo',
        {
          ...GRADING_BODY,
          predictions: [
            { imageId: 'idrid_01', grade: 0 },
            { imageId: 'idrid_01', grade: 1 },
          ],
        },
        PARTICIPANT,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.createSubmission).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'FAILED',
        routeVersionId: SERVING_VERSIONS.PREDICTIONS.versionId,
      }),
    );
  });

  it.each([
    [
      'NO_VERSION',
      { ok: false, reason: 'NO_VERSION', mode: 'PREDICTIONS' },
      'no evaluation method version is registered',
    ],
    [
      'VERSION_CLOSED',
      {
        ok: false,
        reason: 'VERSION_CLOSED',
        mode: 'PREDICTIONS',
        pinned: { ...SERVING_VERSIONS.PREDICTIONS, reviewStatus: 'REJECTED' },
      },
      'oci-predictions-scoring@1.0.0) is REJECTED',
    ],
  ] as const)(
    'refuses with a 409 %s, before the quota, the scoring and any row (#583)',
    async (reason, outcome, says) => {
      routes.resolveServingVersion.mockResolvedValueOnce(outcome);

      const err = await service
        .submitPredictions('idrid-grading-demo', GRADING_BODY, PARTICIPANT)
        .catch((e: unknown) => e);

      expect(err).toBeInstanceOf(ConflictException);
      const body = (err as ConflictException).getResponse();
      expect(body).toMatchObject({ statusCode: 409, code: 'NO_METHOD_VERSION', reason });
      expect((body as { message: string }).message).toContain(says);
      expect((body as { message: string }).message).toContain('no submission was used');
      expect(repo.countScoredSubmissionsForParticipant).not.toHaveBeenCalled();
      expect(repo.createSubmission).not.toHaveBeenCalled();
      expect(audit.events).toHaveLength(0);
    },
  );

  it('attributes a seam submission to the reference route and to the entrant it names', async () => {
    const seam = {
      submittedBy: '22222222-2222-5222-8222-222222222222',
      externalSubmissionId: '9001',
      externalChallengeId: '493',
    };

    await service.submitPredictions('idrid-grading-demo', GRADING_BODY, undefined, seam);

    expect(routes.resolveServingVersion).toHaveBeenCalledWith('PREDICTIONS');
    expect(repo.createSubmission).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'SCORED',
        routeId: SERVING_VERSIONS.PREDICTIONS.routeId,
        routeVersion: '1.0.0',
        routeVersionId: SERVING_VERSIONS.PREDICTIONS.versionId,
        externalSubmissionId: '9001',
        externalChallengeId: '493',
      }),
    );
    // The quota is counted against the entrant the seam named, not a caller.
    expect(repo.countScoredSubmissionsForParticipant).toHaveBeenCalledWith(
      expect.objectContaining({ submittedBy: seam.submittedBy }),
    );
  });

  it('404s on an unknown task without writing anything', async () => {
    repo.findScoringContext.mockResolvedValue(null);

    await expect(
      service.submitPredictions(
        'nope',
        {
          methodName: 'baseline',
          intent: 'SCORED',
          predictions: [{ imageId: 'idrid_01', grade: 0 }],
        },
        PARTICIPANT,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.createSubmission).not.toHaveBeenCalled();
  });

  it('persists FAILED + 400s on a duplicate imageId', async () => {
    await expect(
      service.submitPredictions(
        'idrid-grading-demo',
        {
          methodName: 'baseline',
          intent: 'SCORED',
          predictions: [
            { imageId: 'idrid_01', grade: 0 },
            { imageId: 'idrid_01', grade: 2 },
          ],
        },
        PARTICIPANT,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(repo.createSubmission).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'FAILED', scores: null }),
    );
  });
});

// ---------------------------------------------------------------------------
// Mode 2 dispatch.
// ---------------------------------------------------------------------------

describe('EvaluationService.submitContainer (Mode 2 — dispatch)', () => {
  beforeEach(() => {
    repo.findTaskRefBySlug.mockResolvedValue({ id: TASK_ID, slug: 'idrid-grading-demo' });
    repo.createContainerSubmission.mockResolvedValue({ id: SUBMISSION_ID });
  });

  it('persists PENDING + CONTAINER and enqueues a contract-valid message', async () => {
    const user = { sub: 'cognito-sub-1' } as unknown as CognitoAccessTokenPayload;

    const out = await service.submitContainer('idrid-grading-demo', containerBody(), user);

    expect(out).toEqual({ id: SUBMISSION_ID, status: 'PENDING' });

    // The dispatch record carries what the later result needs to be correlated.
    expect(repo.createContainerSubmission).toHaveBeenCalledWith(
      expect.objectContaining({
        taskId: TASK_ID,
        methodName: 'acme-dr-grader',
        imageRef: IMAGE_REF,
        imageDigest: DIGEST,
        // Pinned to the version that serves sealed runs (#583).
        routeId: SERVING_VERSIONS.CONTAINER.routeId,
        routeVersion: '1.0.0',
        routeVersionId: SERVING_VERSIONS.CONTAINER.versionId,
      }),
    );
    expect(routes.resolveServingVersion).toHaveBeenCalledWith('CONTAINER');
    // Nothing was scored, and the hidden ground truth was never loaded.
    expect(repo.createSubmission).not.toHaveBeenCalled();
    expect(repo.findScoringContext).not.toHaveBeenCalled();

    expect(queue.publish).toHaveBeenCalledTimes(1);
    const message: unknown = queue.publish.mock.calls[0]?.[0];
    const parsed = SealedRunMessageSchema.safeParse(message);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.submissionId).toBe(SUBMISSION_ID);
    expect(parsed.data.taskSlug).toBe('idrid-grading-demo');
    expect(parsed.data.imageRef).toBe(IMAGE_REF);
    expect(parsed.data.imageDigest).toBe(DIGEST);
    // The worker reports this version back and the outbox checks it (#583).
    expect(parsed.data.routeId).toBe(SERVING_VERSIONS.CONTAINER.routeId);
    expect(parsed.data.routeVersion).toBe('1.0.0');
    expect(parsed.data.timeoutSec).toBe(1800);
    expect(parsed.data.callbackUrl).toBe(
      `https://dev.oci.ai4h.net/v2/submissions/${SUBMISSION_ID}/result`,
    );
    expect(Date.parse(parsed.data.deadline)).toBeGreaterThan(Date.now());
    // The queue message must not carry ground truth or anything derived from it.
    expect(JSON.stringify(parsed.data)).not.toContain('idrid_01');
  });

  it('404s on an unknown task before touching the queue', async () => {
    repo.findTaskRefBySlug.mockResolvedValue(null);

    await expect(
      service.submitContainer('nope', containerBody(), PARTICIPANT),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(repo.createContainerSubmission).not.toHaveBeenCalled();
    expect(queue.publish).not.toHaveBeenCalled();
  });

  it('409s when no version serves sealed runs, before the queue check and any row (#583)', async () => {
    routes.resolveServingVersion.mockResolvedValueOnce({
      ok: false,
      reason: 'NO_VERSION',
      mode: 'CONTAINER',
    });
    queue.missingConfig.mockReturnValue(['OCI_EVAL_QUEUE_URL']);

    const err = await service
      .submitContainer('idrid-grading-demo', containerBody(), PARTICIPANT)
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).getResponse()).toMatchObject({
      code: 'NO_METHOD_VERSION',
      reason: 'NO_VERSION',
    });
    expect(repo.countScoredSubmissionsForParticipant).not.toHaveBeenCalled();
    expect(repo.createContainerSubmission).not.toHaveBeenCalled();
    expect(queue.publish).not.toHaveBeenCalled();
  });

  it('503s when the queue is not configured — and writes no PENDING row', async () => {
    queue.missingConfig.mockReturnValue(['OCI_EVAL_QUEUE_URL']);

    await expect(
      service.submitContainer('idrid-grading-demo', containerBody(), PARTICIPANT),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(repo.createContainerSubmission).not.toHaveBeenCalled();
    expect(queue.publish).not.toHaveBeenCalled();
  });

  it('400s when imageRef is not pinned to the submitted digest', async () => {
    const other = `sha256:${'b'.repeat(64)}`;

    await expect(
      service.submitContainer(
        'idrid-grading-demo',
        containerBody({ imageDigest: other }),
        PARTICIPANT,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.createContainerSubmission).not.toHaveBeenCalled();
    expect(queue.publish).not.toHaveBeenCalled();
  });

  it('marks the submission FAILED (INTERNAL_ERROR) when publishing throws', async () => {
    queue.publish.mockRejectedValue(new Error('AWS.SimpleQueueService.NonExistentQueue'));

    await expect(
      service.submitContainer('idrid-grading-demo', containerBody(), PARTICIPANT),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(repo.applyResult).toHaveBeenCalledWith(
      SUBMISSION_ID,
      expect.objectContaining({ status: 'FAILED', failureCode: 'INTERNAL_ERROR' }),
    );
  });
});

// ---------------------------------------------------------------------------
// #441: the task's item-ID key set is part of the public detail response.
//
// A Mode 1 participant keys `predictions.json` on these identifiers. Before
// this they were reachable only by reading the dataset's Croissant manifest and
// stripping the file extension, which nothing documented — so a guessed
// convention scored as coverage 0 and read as a bad model rather than as bad
// plumbing. The key set is not secret: every sealed run is handed the same set
// as `/input/index.json`.
//
// What must stay true is the other half of that boundary — the response carries
// keys and never a label.
// ---------------------------------------------------------------------------
describe('getTaskDetail — item IDs', () => {
  /** Deliberately unsorted, and non-contiguous like the real IDRiD slice. */
  const STORED_KEYS = ['IDRiD_101', 'IDRiD_001', 'IDRiD_018', 'IDRiD_003'];

  function detailRow(over: Record<string, unknown> = {}) {
    return {
      id: TASK_ID,
      slug: 'idrid-dr-grading',
      name: 'IDRiD — diabetic retinopathy severity grading (demo)',
      datasetSlug: 'idrid-grading-demo',
      taskKind: 'GRADING',
      numClasses: 5,
      referableThreshold: 2,
      positiveClassName: null,
      createdAt: new Date('2026-08-01T00:00:00.000Z'),
      updatedAt: new Date('2026-08-01T00:00:00.000Z'),
      itemIds: [...STORED_KEYS].sort(),
      subgroupFields: [],
      submissions: [],
      ...over,
    };
  }

  it('returns every item ID, sorted, with a matching count', async () => {
    repo.findBySlugWithSubmissions.mockResolvedValue(detailRow());

    const detail = await service.getTaskDetail('idrid-dr-grading');

    expect(detail.itemIds).toEqual(['IDRiD_001', 'IDRiD_003', 'IDRiD_018', 'IDRiD_101']);
    expect(detail.itemCount).toBe(4);
  });

  it('asks only for the model cards of exported results (#805)', async () => {
    repo.findBySlugWithSubmissions.mockResolvedValue(detailRow());

    const doc = await service.getTaskResultsExport('idrid-dr-grading', 'https://oci.example');

    expect(repo.findPublishedModelCardsForSubmissions).toHaveBeenCalledWith([]);
    expect(doc['@graph']).toEqual([]);
  });

  it('reports itemCount 0 for a task with no items rather than omitting it', async () => {
    repo.findBySlugWithSubmissions.mockResolvedValue(detailRow({ itemIds: [] }));

    const detail = await service.getTaskDetail('empty-task');

    expect(detail.itemIds).toEqual([]);
    expect(detail.itemCount).toBe(0);
  });

  it('carries the keys and NO label — the response validates and contains no grade', async () => {
    repo.findBySlugWithSubmissions.mockResolvedValue(detailRow());

    const detail = await service.getTaskDetail('idrid-dr-grading');
    const parsed = EvaluationTaskDetailSchema.safeParse(detail);
    expect(parsed.success).toBe(true);

    // The structural guarantee: the row the service is handed has no field a
    // label could arrive in, so there is nothing to filter out here. Assert the
    // observable consequence — a `{id: grade}` map would serialise the grades
    // alongside the ids, and an array of ids cannot.
    expect(Array.isArray(detail.itemIds)).toBe(true);
    expect(detail.itemIds.every((id) => typeof id === 'string')).toBe(true);
    expect(detail).not.toHaveProperty('groundTruth');
    expect(Object.keys(detail)).not.toContain('groundTruth');
  });

  it('404s on an unknown task', async () => {
    repo.findBySlugWithSubmissions.mockResolvedValue(null);

    await expect(service.getTaskDetail('nope')).rejects.toBeInstanceOf(NotFoundException);
  });
});

// ---------------------------------------------------------------------------
// #653: the four evaluation audit events. Each carries ids, the method version
// and sha256 hashes; none carries a prediction, a label or a refusal text that
// could quote one. The item ids below are distinctive so that "no item id
// appears anywhere in the payload" is a real check: a prediction or a label
// cannot be written down without the item it belongs to, and a flat payload
// has no field a list or a map of them could arrive in.
// ---------------------------------------------------------------------------

describe('evaluation audit events (#653)', () => {
  const ITEM_IDS = ['case-alpha-0001', 'case-bravo-0002', 'case-charlie-0003', 'case-delta-0004'];
  const LABELS: Record<string, number> = {
    'case-alpha-0001': 0,
    'case-bravo-0002': 1,
    'case-charlie-0003': 3,
    'case-delta-0004': 4,
  };
  const PREDICTIONS = [
    { imageId: 'case-alpha-0001', grade: 0 },
    { imageId: 'case-bravo-0002', grade: 2 },
    { imageId: 'case-charlie-0003', grade: 3 },
    { imageId: 'case-delta-0004', grade: 4 },
  ];
  const BODY = {
    methodName: 'audited-method',
    intent: 'SCORED' as const,
    predictions: PREDICTIONS,
  };
  const ACTOR = cognitoSubAsUuid('participant-sub');

  const SUBMITTED_KEYS = [
    'externalChallengeId',
    'externalSubmissionId',
    'methodName',
    'mode',
    'modelCardId',
    'predictionCount',
    'predictionsSha256',
    'routeId',
    'routeVersion',
    'routeVersionId',
    'taskId',
    'taskKind',
    'taskSlug',
  ];
  const PREDICTIONS_FAILED_KEYS = [
    'failureCode',
    'methodName',
    'mode',
    'predictionsSha256',
    'routeId',
    'routeVersion',
    'routeVersionId',
    'taskId',
    'taskSlug',
  ];
  const CONTAINER_SUBMITTED_KEYS = [
    'imageDigest',
    'methodName',
    'mode',
    'modelCardId',
    'routeId',
    'routeVersion',
    'routeVersionId',
    'taskId',
    'taskSlug',
  ];
  const TASK_CREATED_KEYS = [
    'datasetSlug',
    'groundTruthSha256',
    'itemCount',
    'numClasses',
    'positiveClassName',
    'referableThreshold',
    'slug',
    'subgroupFields',
    'taskKind',
  ];

  const keysOf = (payload: Record<string, unknown>) => Object.keys(payload).sort();

  /** Every recorded payload is flat and names no item. */
  function expectNoItemData(): void {
    expect(audit.events.length).toBeGreaterThan(0);
    for (const e of audit.events) {
      expect(isFlatPayload(e.payload), `${e.action} payload is flat`).toBe(true);
      const json = JSON.stringify(e.payload);
      for (const id of ITEM_IDS) expect(json, `${e.action} names ${id}`).not.toContain(id);
    }
  }

  beforeEach(() => {
    repo.findScoringContext.mockResolvedValue({
      id: TASK_ID,
      taskKind: 'GRADING' as const,
      numClasses: 5,
      referableThreshold: 2,
      groundTruth: LABELS,
      subgroups: null,
    });
    repo.createSubmission.mockResolvedValue({ id: SUBMISSION_ID });
  });

  describe('Mode 1 scored submission', () => {
    it('records evaluation.submitted then evaluation.scored, with hashes and no content', async () => {
      const out = await service.submitPredictions('audited-task', BODY, PARTICIPANT);

      expect(audit.actions()).toEqual(['evaluation.submitted', 'evaluation.scored']);
      const submitted = audit.only('evaluation.submitted');
      const scored = audit.only('evaluation.scored');
      for (const e of [submitted, scored]) {
        // `emit`: the score is stored, so an audit failure must not become a 500.
        expect(e.via).toBe('emit');
        expect(e.subjectType).toBe('evaluation-submission');
        expect(e.subjectId).toBe(SUBMISSION_ID);
        expect(e.actorUserId).toBe(ACTOR);
      }
      expect(keysOf(submitted.payload)).toEqual(SUBMITTED_KEYS);
      expect(keysOf(scored.payload)).toEqual([...SUBMITTED_KEYS, 'scoresSha256'].sort());
      expect(submitted.payload).toMatchObject({
        taskId: TASK_ID,
        taskSlug: 'audited-task',
        taskKind: 'GRADING',
        mode: 'PREDICTIONS',
        methodName: 'audited-method',
        // Every submission records the method version it is pinned to (#583).
        routeId: SERVING_VERSIONS.PREDICTIONS.routeId,
        routeVersion: '1.0.0',
        routeVersionId: SERVING_VERSIONS.PREDICTIONS.versionId,
        predictionCount: 4,
        predictionsSha256: canonicalSha256(PREDICTIONS),
      });
      expect(scored.payload['predictionsSha256']).toBe(canonicalSha256(PREDICTIONS));
      expect(scored.payload['scoresSha256']).toBe(canonicalSha256(out.scores));
      expectNoItemData();
    });

    it('carries the method version and the EvalAI ids for a seam submission', async () => {
      const seam = {
        submittedBy: '33333333-3333-5333-8333-333333333333',
        externalSubmissionId: '9001',
        externalChallengeId: '493',
      };
      await service.submitPredictions('audited-task', BODY, undefined, seam);

      for (const action of ['evaluation.submitted', 'evaluation.scored']) {
        const e = audit.only(action);
        expect(e.actorUserId).toBe(seam.submittedBy);
        expect(e.payload).toMatchObject({
          routeId: SERVING_VERSIONS.PREDICTIONS.routeId,
          routeVersion: '1.0.0',
          routeVersionId: SERVING_VERSIONS.PREDICTIONS.versionId,
          externalSubmissionId: '9001',
          externalChallengeId: '493',
        });
      }
      expectNoItemData();
    });

    it('records nothing for an anonymous caller or one over quota', async () => {
      await expect(service.submitPredictions('audited-task', BODY)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      repo.countScoredSubmissionsForParticipant.mockResolvedValue(10_000);
      await expect(
        service.submitPredictions('audited-task', BODY, PARTICIPANT),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(audit.events).toEqual([]);
    });
  });

  describe('Mode 1 refused file', () => {
    it('records only evaluation.failed, synchronously, without the reason that quotes an item', async () => {
      const duplicate = [...PREDICTIONS, { imageId: 'case-alpha-0001', grade: 1 }];
      const err: unknown = await service
        .submitPredictions('audited-task', { ...BODY, predictions: duplicate }, PARTICIPANT)
        .catch((e: unknown) => e);

      // The caller's answer is unchanged: a 400 naming the item.
      expect(err).toBeInstanceOf(BadRequestException);
      expect(JSON.stringify((err as BadRequestException).getResponse())).toContain(
        'case-alpha-0001',
      );

      expect(audit.actions()).toEqual(['evaluation.failed']);
      const failed = audit.only('evaluation.failed');
      expect(failed.via).toBe('emitSync');
      expect(failed.subjectId).toBe(SUBMISSION_ID);
      expect(failed.actorUserId).toBe(ACTOR);
      expect(keysOf(failed.payload)).toEqual(PREDICTIONS_FAILED_KEYS);
      expect(failed.payload).toMatchObject({
        taskId: TASK_ID,
        taskSlug: 'audited-task',
        mode: 'PREDICTIONS',
        failureCode: null,
        predictionsSha256: canonicalSha256(duplicate),
      });
      expectNoItemData();
    });

    it('leaves out a scoring refusal that quotes a predicted label', async () => {
      const outOfRange = [{ imageId: 'case-alpha-0001', grade: 77 }];
      await expect(
        service.submitPredictions(
          'audited-task',
          { ...BODY, predictions: outOfRange },
          PARTICIPANT,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);

      const failed = audit.only('evaluation.failed');
      expect(keysOf(failed.payload)).toEqual(PREDICTIONS_FAILED_KEYS);
      // The hash is hex and may contain the digits by chance; nothing else may.
      const { predictionsSha256, ...rest } = failed.payload;
      expect(predictionsSha256).toBe(canonicalSha256(outOfRange));
      expect(JSON.stringify(rest)).not.toContain('77');
      expectNoItemData();
    });

    it('surfaces a failed audit write instead of the 400, as the other synchronous emitters do', async () => {
      audit.emitSyncError = new Error('audit insert failed');
      const duplicate = [...PREDICTIONS, { imageId: 'case-alpha-0001', grade: 1 }];
      await expect(
        service.submitPredictions('audited-task', { ...BODY, predictions: duplicate }, PARTICIPANT),
      ).rejects.toThrow('audit insert failed');
    });
  });

  describe('Mode 2 container submission', () => {
    beforeEach(() => {
      repo.findTaskRefBySlug.mockResolvedValue({ id: TASK_ID, slug: 'audited-task' });
      repo.createContainerSubmission.mockResolvedValue({ id: SUBMISSION_ID });
    });

    it('records evaluation.submitted with the image digest at dispatch', async () => {
      await service.submitContainer('audited-task', containerBody(), PARTICIPANT);

      expect(audit.actions()).toEqual(['evaluation.submitted']);
      const submitted = audit.only('evaluation.submitted');
      expect(submitted.via).toBe('emit');
      expect(submitted.subjectId).toBe(SUBMISSION_ID);
      expect(submitted.actorUserId).toBe(ACTOR);
      expect(keysOf(submitted.payload)).toEqual(CONTAINER_SUBMITTED_KEYS);
      expect(submitted.payload).toMatchObject({
        mode: 'CONTAINER',
        imageDigest: DIGEST,
        routeId: SERVING_VERSIONS.CONTAINER.routeId,
        routeVersion: '1.0.0',
        routeVersionId: SERVING_VERSIONS.CONTAINER.versionId,
      });
      expectNoItemData();
    });

    it('records evaluation.failed synchronously when the dispatch cannot be published', async () => {
      queue.publish.mockRejectedValue(new Error('queue down'));

      await expect(
        service.submitContainer('audited-task', containerBody(), PARTICIPANT),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);

      expect(audit.actions()).toEqual(['evaluation.submitted', 'evaluation.failed']);
      const failed = audit.only('evaluation.failed');
      expect(failed.via).toBe('emitSync');
      expect(keysOf(failed.payload)).toEqual([...CONTAINER_SUBMITTED_KEYS, 'failureCode'].sort());
      expect(failed.payload['failureCode']).toBe('INTERNAL_ERROR');
      expectNoItemData();
    });

    it('records nothing when dispatch is not configured', async () => {
      queue.missingConfig.mockReturnValue(['OCI_EVAL_QUEUE_URL']);
      await expect(
        service.submitContainer('audited-task', containerBody(), PARTICIPANT),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(audit.events).toEqual([]);
    });
  });

  describe('validation submissions', () => {
    it('record nothing: they write no row', async () => {
      repo.findTaskItemIds.mockResolvedValue({
        slug: 'audited-task',
        itemIds: ITEM_IDS,
        numClasses: 5,
        taskKind: 'GRADING',
      });
      repo.findTaskRefBySlug.mockResolvedValue({ id: TASK_ID, slug: 'audited-task' });
      await service.validatePredictions('audited-task', { ...BODY, intent: 'VALIDATION' });
      await service.validateContainer('audited-task', containerBody({ intent: 'VALIDATION' }));
      expect(audit.events).toEqual([]);
    });
  });

  describe('task creation', () => {
    const HOST = { sub: 'host-sub' } as unknown as CognitoAccessTokenPayload;

    const TASKS: {
      kind: string;
      body: CreateEvaluationTaskRequest;
      positiveClassName: string | null;
    }[] = [
      {
        kind: 'GRADING',
        body: {
          slug: 'new-task',
          name: 'Grading',
          datasetSlug: 'ds-grading',
          taskKind: 'GRADING',
          numClasses: 5,
          referableThreshold: 2,
          groundTruth: LABELS,
        },
        positiveClassName: null,
      },
      {
        kind: 'CLASSIFICATION',
        body: {
          slug: 'new-task',
          name: 'Classes',
          datasetSlug: 'ds-classes',
          taskKind: 'CLASSIFICATION',
          numClasses: 5,
          referableThreshold: 1,
          groundTruth: LABELS,
        },
        positiveClassName: null,
      },
      {
        kind: 'BINARY_DIAGNOSTIC',
        body: {
          slug: 'new-task',
          name: 'Binary',
          datasetSlug: 'ds-binary',
          taskKind: 'BINARY_DIAGNOSTIC',
          numClasses: 2,
          referableThreshold: 1,
          positiveClassName: 'Finding present',
          groundTruth: {
            'case-alpha-0001': 1,
            'case-bravo-0002': 0,
            'case-charlie-0003': 1,
            'case-delta-0004': 0,
          },
          subgroups: {
            fields: [
              {
                key: 'site',
                label: 'Site',
                values: [
                  { value: 'site-north', label: 'North' },
                  { value: 'site-south', label: 'South' },
                ],
              },
            ],
            values: {
              'case-alpha-0001': { site: 'site-north' },
              'case-bravo-0002': { site: 'site-north' },
              'case-charlie-0003': { site: 'site-south' },
              'case-delta-0004': { site: 'site-south' },
            },
          },
        },
        positiveClassName: 'Finding present',
      },
    ];

    it.each(TASKS)(
      'records evaluation.task.created for a $kind task, with the answer key by hash only',
      async ({ body, positiveClassName }) => {
        await service.createTask(body, HOST);

        expect(audit.actions()).toEqual(['evaluation.task.created']);
        const created = audit.only('evaluation.task.created');
        expect(created.via).toBe('emitSync');
        expect(created.subjectType).toBe('evaluation-task');
        expect(created.subjectId).toBe(TASK_ID);
        expect(created.actorUserId).toBe(cognitoSubAsUuid('host-sub'));
        expect(keysOf(created.payload)).toEqual(TASK_CREATED_KEYS);
        expect(created.payload).toEqual({
          slug: 'new-task',
          datasetSlug: body.datasetSlug,
          taskKind: body.taskKind,
          numClasses: body.numClasses,
          referableThreshold: body.referableThreshold,
          positiveClassName,
          itemCount: 4,
          subgroupFields: body.subgroups ? ['site'] : [],
          groundTruthSha256: canonicalSha256(body.groundTruth),
        });
        expectNoItemData();
        // Nor which item has which subgroup value: that map is held like the key.
        expect(JSON.stringify(created.payload)).not.toContain('site-north');
      },
    );

    it('records nothing when the slug is taken', async () => {
      repo.createTask.mockRejectedValue(
        Object.assign(
          new Prisma.PrismaClientKnownRequestError('unique constraint failed', {
            code: 'P2002',
            clientVersion: 'test',
          }),
          { code: 'P2002' },
        ),
      );
      const first = TASKS[0];
      if (!first) throw new Error('no task fixture');
      await expect(service.createTask(first.body, HOST)).rejects.toBeInstanceOf(ConflictException);
      expect(audit.events).toEqual([]);
    });
  });
});
