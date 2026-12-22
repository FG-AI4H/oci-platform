import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { AuditEmitter } from '@oci/audit';
import type { ModelCardPackage } from '@oci/database';
import { SANDBOX_MODEL_PACKAGE_PROFILE, type ModelFactsLabel } from '@oci/shared-types';
import {
  allowedTransitionsFrom,
  canEditModelCard,
  canTransition,
  isModelCardReviewerGroups,
  mayMoveModelCard,
  modelCardVisibleTo,
  type ChangeModelCardStatusRequest,
  type CreateModelCardRequest,
  type ListModelCardsQuery,
  type ListModelCardsResponse,
  type ListModelCardsForDatasetResponse,
  type ListMyModelCardsResponse,
  type ModelCardDatasetFacts,
  type ModelCardDatasetRef,
  type ModelCardDatasetRefInput,
  type ModelCardDatasetRole,
  type ModelCardEvaluatedOn,
  type ModelCardIoSchema,
  type ModelCardResponse,
  type ModelCardSummary,
  type PublicModelCard,
  type UpdateModelCardRequest,
} from '@oci/shared-types';
import type { CognitoAccessTokenPayload } from 'aws-jwt-verify/jwt-model';
import { cognitoSubAsUuid } from '../../auth/cognito-sub.js';
import {
  ArtefactSigningKeyService,
  ArtefactSigningUnavailableError,
} from '../artefact-signing/artefact-signing-key.service.js';
import { AUDIT_EMITTER } from '../audit/audit.module.js';
import { CatalogService, type DatasetReferenceFacts } from '../catalog/catalog.service.js';
import { ModelCardEvidenceService } from '../evaluation/model-card-evidence.service.js';
import { IntendedUseService } from '../intended-use/intended-use.service.js';
import {
  PredictionRepository,
  toModelCardResponse,
  toMyModelCardSummary,
  toPublicModelCard,
  type DatasetRefArgs,
  type IssuePackageArgs,
  type ModelCardWithRefs,
} from './prediction.repository.js';
import { toModelIndex, type ModelIndex } from './model-index.js';
import { buildModelFactsLabel } from './renderers/model-facts-label.js';
import { renderModelFactsMarkdown } from './renderers/render-model-facts-markdown.js';
import {
  modelCardPackageGaps,
  renderSandboxModelPackage,
  signSandboxModelPackage,
  type ModelCardPackageGap,
} from './renderers/sandbox-model-package.js';

/**
 * A card's Sandbox model package as served (#586): `withdrawn` is answered
 * with HTTP 410 and the package marked withdrawn, as the challenge platform
 * does. `document` is the signed JSON as issued, sent byte for byte.
 */
export interface ModelCardPackageResult {
  status: 'published' | 'withdrawn';
  document: string;
}

/**
 * Prediction service (#260, ADR-0013 amended + ADR-0015).
 *
 * Owns the AI-submission lifecycle. The Intended-Use Statement attaches
 * to the model card here — never to a dataset. On submit we re-validate
 * the IUS through `IntendedUseService` (so the risk-tier-override rule
 * from ADR-0013 §2 is enforced identically to the rest of the platform),
 * check the slug is free + any semver parent exists, persist, and emit
 * the `prediction.modelcard.created` audit event (ADR-0014).
 */
/**
 * After a failed attempt, how long a read waits before it tries again to
 * sign a withdrawn card's pending WITHDRAWN package (#586). Keeps a public
 * endpoint from calling KMS on every request while the key is unavailable.
 */
const PENDING_WITHDRAWAL_RETRY_MS = 60_000;

@Injectable()
export class PredictionService {
  private readonly logger = new Logger(PredictionService.name);
  /** Epoch ms before which no read tries to sign a pending WITHDRAWN package. */
  private pendingWithdrawalRetryAt = 0;

  constructor(
    @Inject(PredictionRepository) private readonly repo: PredictionRepository,
    @Inject(IntendedUseService) private readonly intendedUse: IntendedUseService,
    @Inject(AUDIT_EMITTER) private readonly audit: AuditEmitter,
    @Inject(ModelCardEvidenceService) private readonly evidence: ModelCardEvidenceService,
    @Inject(CatalogService) private readonly catalog: CatalogService,
    @Inject(ArtefactSigningKeyService) private readonly signingKey: ArtefactSigningKeyService,
  ) {}

  async submit(
    body: CreateModelCardRequest,
    user: CognitoAccessTokenPayload,
  ): Promise<ModelCardResponse> {
    // The request schema already guarantees the IUS is present + shaped;
    // re-run it through IntendedUseService so the tier-override justification
    // rule (ADR-0013 §2) is enforced consistently. Throws 400 if invalid.
    const ius = this.intendedUse.validate(body.intendedUse);

    if (body.parentModelCardId) {
      const parent = await this.repo.findById(body.parentModelCardId);
      if (!parent) {
        throw new NotFoundException(`Parent model card '${body.parentModelCardId}' not found`);
      }
    }

    const clash = await this.repo.findBySlug(body.slug);
    if (clash) throw new ConflictException(`Model card slug '${body.slug}' already exists`);

    const datasetRefs = await this.datasetRefArgs(body.datasetRefs, user, []);
    await this.checkIoSchema(body.ioSchema);

    const actorUserId = cognitoSubAsUuid(user.sub);
    const created = await this.repo.create({
      slug: body.slug,
      submitterUserId: actorUserId,
      intendedUse: ius,
      modelClass: body.modelClass,
      architectureSummary: body.architectureSummary,
      trainingDataLineage: body.trainingDataLineage,
      parentModelCardId: body.parentModelCardId ?? null,
      versionMajorMinorPatch: body.versionMajorMinorPatch,
      changeJustification: body.changeJustification ?? null,
      materialChange: body.materialChange,
      trainingDataJurisdictions: body.trainingDataJurisdictions,
      datasetRefs,
      generativeAi: body.generativeAi,
      lmmSpecificLimitations: body.lmmSpecificLimitations ?? null,
      modelDeveloper: body.modelDeveloper,
      developerContact: body.developerContact,
      clinicalSummary: body.clinicalSummary ?? null,
      regulatoryApproval: body.regulatoryApproval ?? null,
      knownBiasesOrEthicalConsiderations: body.knownBiasesOrEthicalConsiderations ?? null,
      biasMitigationApproaches: body.biasMitigationApproaches ?? null,
      ongoingMaintenance: body.ongoingMaintenance ?? null,
      securityPosture: body.securityPosture ?? null,
      artefactRef: body.artefactRef ?? null,
      imageDigest: body.imageDigest ?? null,
      licence: body.licence ?? null,
      ioSchema: body.ioSchema ?? null,
      runtime: body.runtime ?? null,
      sbomRef: body.sbomRef ?? null,
    });

    await this.audit.emitSync({
      module: 'prediction',
      action: 'modelcard.created',
      subjectType: 'model-card',
      subjectId: created.id,
      actorUserId,
      payload: {
        slug: created.slug,
        modelClass: created.modelClass,
        riskTier: ius.riskTier,
        version: created.versionMajorMinorPatch,
      },
    });

    this.logger.log(
      `prediction.modelcard.created slug=${created.slug} class=${created.modelClass} tier=${ius.riskTier}`,
    );
    return this.present(created, user, true);
  }

  /**
   * Edit a card (#651). The rule is `canEditModelCard` in @oci/shared-types:
   * DRAFT only, submitter only. Someone who cannot see the card gets the same
   * 404 as for a missing slug; a reviewer who can see it but did not file it
   * gets a 403; the submitter editing a card that is no longer DRAFT gets a
   * 409, since returning it to DRAFT first would make the edit possible.
   *
   * A new Intended-Use Statement goes through `IntendedUseService.validate`,
   * the same check as on create. The audit event names the changed fields,
   * not their values.
   */
  async update(
    slug: string,
    body: UpdateModelCardRequest,
    user: CognitoAccessTokenPayload,
  ): Promise<ModelCardResponse> {
    const existing = await this.findVisible(slug, user);
    const actorUserId = cognitoSubAsUuid(user.sub);
    const isSubmitter = existing.submitterUserId === actorUserId;
    if (!isSubmitter) {
      throw new ForbiddenException(`Only the submitter may edit model card '${slug}'`);
    }
    if (
      !canEditModelCard(existing.status, { isSubmitter, isReviewer: isModelCardReviewer(user) })
    ) {
      throw new ConflictException(
        `Model card '${slug}' is ${existing.status}; only a DRAFT card can be edited`,
      );
    }

    const ius = body.intendedUse ? this.intendedUse.validate(body.intendedUse) : undefined;
    const datasetRefs =
      body.datasetRefs === undefined
        ? undefined
        : await this.datasetRefArgs(body.datasetRefs, user, existing.datasetRefs);
    await this.checkIoSchema(body.ioSchema);
    const updated = await this.repo.update(existing.id, {
      ...body,
      intendedUse: ius,
      datasetRefs,
    });

    await this.audit.emitSync({
      module: 'prediction',
      action: 'modelcard.updated',
      subjectType: 'model-card',
      subjectId: updated.id,
      actorUserId,
      payload: {
        slug: updated.slug,
        fields: changedFields(body),
        riskTier: (updated.intendedUse as { riskTier?: string }).riskTier ?? null,
      },
    });

    this.logger.log(`prediction.modelcard.updated slug=${slug}`);
    return this.present(updated, user, true);
  }

  /** The caller's own cards, every status (#651). */
  async listMine(user: CognitoAccessTokenPayload): Promise<ListMyModelCardsResponse> {
    const rows = await this.repo.listBySubmitter(cognitoSubAsUuid(user.sub));
    return { items: rows.map(toMyModelCardSummary) };
  }

  /**
   * Drive the model-card lifecycle (#432). Transitions are validated against
   * the table in `@oci/shared-types` — an illegal move is a 400 that names the
   * moves actually available, and a no-op re-statement of the current status is
   * a 409 rather than a silent success. Every accepted move emits an audit
   * event (ADR-0014); a rejected one writes nothing.
   */
  async changeStatus(
    slug: string,
    body: ChangeModelCardStatusRequest,
    user: CognitoAccessTokenPayload,
  ): Promise<ModelCardResponse> {
    const existing = await this.findVisible(slug, user);

    const from = existing.status;
    const to = body.status;

    if (from === to) {
      throw new ConflictException(`Model card '${slug}' is already ${from}`);
    }
    if (!canTransition(from, to)) {
      const allowed = allowedTransitionsFrom(from);
      throw new BadRequestException(
        allowed.length === 0
          ? `Model card '${slug}' is ${from}, which is terminal — no transitions are allowed`
          : `Cannot move model card '${slug}' from ${from} to ${to}. Allowed: ${allowed.join(', ')}`,
      );
    }

    // Who may make the move: the rule lives in @oci/shared-types
    // (`mayMoveModelCard`) so the web app shows exactly the buttons this
    // check accepts. Submitting is the submitter's act; publishing is a
    // reviewer's, and never the submitter's own card.
    const actorUserId = cognitoSubAsUuid(user.sub);
    const isSubmitter = existing.submitterUserId === actorUserId;
    const isReviewer = isModelCardReviewer(user);
    if (!mayMoveModelCard(to, { isSubmitter, isReviewer })) {
      throw new ForbiddenException(
        to === 'SUBMITTED'
          ? `Only the submitter may submit model card '${slug}'`
          : isSubmitter
            ? `You submitted model card '${slug}' and cannot publish it`
            : `Moving model card '${slug}' to ${to} requires evaluation-reviewer or admin`,
      );
    }

    // Publishing issues the card's Sandbox model package, and withdrawing it
    // issues a WITHDRAWN one (#586, ADR-0023 D6-D8). The package is rendered
    // and signed first, so a card the package cannot be rendered or signed
    // for is not published. Then the move, the package and the audit events
    // commit together. A withdrawal goes through even when the package cannot
    // be signed: see `packageToIssue`.
    const at = new Date();
    const { issue, pending } = await this.packageToIssue(existing, to, at);
    const updated = await this.repo.moveStatus({
      id: existing.id,
      from,
      to,
      at,
      issue,
      // Written in the move's transaction. Literal `emitSync` calls, so the
      // audit-coverage check (ADR-0014) sees each action.
      record: async (tx, card, issued) => {
        await this.audit.emitSync(
          {
            module: 'prediction',
            action: 'modelcard.status.changed',
            subjectType: 'model-card',
            subjectId: card.id,
            actorUserId,
            payload: {
              slug: card.slug,
              from,
              to,
              reason: body.reason ?? null,
              // ADR-0023 D7: the move records which package it issued.
              ...(issued !== null
                ? {
                    packageProfile: SANDBOX_MODEL_PACKAGE_PROFILE,
                    packageJcsSha256: issued.jcsSha256,
                  }
                : {}),
              // Withdrawn without its signed package: issued later.
              ...(pending ? { packagePending: true } : {}),
            },
          },
          tx,
        );
        if (issued === null) return;
        await this.audit.emitSync(
          {
            module: 'prediction',
            action: 'modelcard.package.issued',
            subjectType: 'model-card',
            subjectId: card.id,
            actorUserId,
            payload: packageIssuedPayload(card.slug, issued),
          },
          tx,
        );
      },
    });
    if (updated === null) {
      throw new ConflictException(
        `Model card '${slug}' is no longer ${from}: someone else moved it meanwhile. Reload it.`,
      );
    }

    this.logger.log(`prediction.modelcard.status.changed slug=${slug} ${from}->${to}`);
    // Whoever may move a card is its submitter or a reviewer.
    return this.present(updated, user, true);
  }

  /**
   * Render the WHO Fig. 7 Model Facts Label for a model card (#261).
   *
   * Gated on a non-DRAFT status: a draft submission has not been put forward as
   * anything, and publishing a clinician-facing label for it would misrepresent
   * it. That gate is exactly what the `status` field added in #432 exists for.
   *
   * Performance rows come from the evaluation submissions linked to the card
   * (#587), read through `ModelCardEvidenceService`, the evaluation module's
   * typed read, never its repository. That module decides where each result
   * stands (published, provisional, not attributed, retracted) by its own
   * publication rule; the label only lays the answer out, published results
   * apart from the rest, and says in `gaps` what it could not show.
   */
  async modelFactsLabel(slug: string, user?: CognitoAccessTokenPayload): Promise<ModelFactsLabel> {
    const row = await this.findVisible(slug, user);
    if (row.status === 'DRAFT') {
      throw new ConflictException(
        `Model card '${slug}' is DRAFT — a Model Facts Label is only rendered once it is submitted or published`,
      );
    }
    return buildModelFactsLabel({
      card: toModelCardResponse(row),
      performance: await this.evidence.performanceFor(row.id),
      generatedAt: new Date(),
    });
  }

  async modelFactsMarkdown(slug: string, user?: CognitoAccessTokenPayload): Promise<string> {
    return renderModelFactsMarkdown(await this.modelFactsLabel(slug, user));
  }

  /**
   * The card's AI for Good Sandbox model package (#586, ADR-0023 D8): the
   * one issued last, exactly as it was issued. Nothing is rendered or signed
   * here, so a read never calls KMS.
   *
   *   - PUBLISHED: the package, to anyone.
   *   - WITHDRAWN: the signed WITHDRAWN package, to anyone, answered with 410
   *     by the controller. The package was public once, and a verifier that
   *     fetched it must be able to learn it was withdrawn without signing in
   *     (#631), as on the challenge platform. A card withdrawn while the key
   *     was unavailable has none yet: this read signs and stores it, and
   *     while it cannot, the package issued last is served, still with 410.
   *     The card's status says it is withdrawn, whatever the package says.
   *   - DRAFT or SUBMITTED: the card's own read rules, so a 404 for anyone
   *     who may not see the card, and a 409 for those who may: nothing has
   *     been issued yet.
   *
   * A card published before packages were issued has none: 404, saying so.
   * The caller cannot fix that; the card's owner gets one by publishing a
   * new version of the card. No placeholder is ever issued: a licence or an
   * artefact the platform made up, under its signature, would be a false
   * claim.
   */
  async sandboxModelPackage(
    slug: string,
    user?: CognitoAccessTokenPayload,
  ): Promise<ModelCardPackageResult> {
    const found = await this.repo.findBySlug(slug);
    const isPublic =
      found !== null && (found.status === 'PUBLISHED' || found.status === 'WITHDRAWN');
    const row = isPublic ? found : await this.findVisible(slug, user);
    if (row.status === 'DRAFT' || row.status === 'SUBMITTED') {
      throw new ConflictException(
        `Model card '${slug}' is ${row.status}; a package is issued only once the card is published`,
      );
    }

    let latest = await this.repo.latestPackage(row.id);
    if (latest === null) {
      throw new NotFoundException({
        message: `No Sandbox model package was issued for model card '${slug}': it was published before packages were. Publishing a new version of the card issues one.`,
        reason: 'no-package-issued',
      });
    }
    if (row.status === 'WITHDRAWN' && latest.status !== 'WITHDRAWN') {
      latest = (await this.issuePendingWithdrawal(row, latest)) ?? latest;
    }
    return {
      status: row.status === 'WITHDRAWN' ? 'withdrawn' : 'published',
      document: latest.document,
    };
  }

  /**
   * Sign and store the WITHDRAWN package of a card withdrawn while the key
   * was unavailable (#586). The package issued last, `null` when it still
   * cannot be signed: then no read tries again for a minute. The audit event
   * has no actor: the platform issues it, not whoever happened to read.
   */
  private async issuePendingWithdrawal(
    card: ModelCardWithRefs,
    latest: ModelCardPackage,
  ): Promise<ModelCardPackage | null> {
    if (Date.now() < this.pendingWithdrawalRetryAt) return null;
    let issue: IssuePackageArgs;
    try {
      issue = await this.signWithdrawal(latest, new Date());
    } catch (err) {
      if (!(err instanceof ArtefactSigningUnavailableError)) throw err;
      this.pendingWithdrawalRetryAt = Date.now() + PENDING_WITHDRAWAL_RETRY_MS;
      this.logger.warn(
        `prediction.modelcard.package.withdrawal-pending slug=${card.slug}: ${err.message}`,
      );
      return null;
    }
    await this.repo.issueWithdrawnPackage({
      modelCardId: card.id,
      issue,
      record: async (tx, issued) => {
        await this.audit.emitSync(
          {
            module: 'prediction',
            action: 'modelcard.package.issued',
            subjectType: 'model-card',
            subjectId: card.id,
            actorUserId: null,
            payload: packageIssuedPayload(card.slug, issued),
          },
          tx,
        );
      },
    });
    // Whether this read stored it or a concurrent one did.
    return this.repo.latestPackage(card.id);
  }

  /**
   * The package a move issues (#586), rendered and signed, or `null` when
   * the move issues none.
   *
   *   - To PUBLISHED: rendered from the card, its linked results and the
   *     datasets an anonymous reader may see; refused (409) when the card
   *     lacks a field the package needs. With no key to sign with, 503 and
   *     the card is not published: the profile has no unsigned package, and
   *     a card published without one would serve none.
   *   - To WITHDRAWN: the package issued last, marked `withdrawn` and dated
   *     now, signed again. Not rendered afresh: a withdrawal must not depend
   *     on the card still being renderable, and it withdraws what was issued.
   *     A card published before packages were issued has none to withdraw.
   *     Withdrawing is a safety action, so the key never blocks it: with no
   *     key, the card is withdrawn with its package `pending`, signed by the
   *     first read that can (`sandboxModelPackage`).
   */
  private async packageToIssue(
    card: ModelCardWithRefs,
    to: ChangeModelCardStatusRequest['status'],
    at: Date,
  ): Promise<{ issue: IssuePackageArgs | null; pending: boolean }> {
    if (to === 'WITHDRAWN') {
      const latest = await this.repo.latestPackage(card.id);
      if (latest === null) return { issue: null, pending: false };
      try {
        return { issue: await this.signWithdrawal(latest, at), pending: false };
      } catch (err) {
        if (!(err instanceof ArtefactSigningUnavailableError)) throw err;
        this.logger.warn(
          `prediction.modelcard.package.withdrawal-pending slug=${card.slug}: ${err.message}`,
        );
        return { issue: null, pending: true };
      }
    }
    if (to !== 'PUBLISHED') return { issue: null, pending: false };

    const evidence = await this.evidence.packageEvidenceFor(card.id);
    const gaps = modelCardPackageGaps(card, evidence);
    if (gaps.length > 0) throw packageGapsConflict(card.slug, gaps);
    const unsigned = renderSandboxModelPackage({
      card,
      evidence,
      datasets: await this.anonymousDatasetFacts(card),
      origin: packageOrigin(),
      status: 'published',
      issuedAt: at,
    });
    try {
      return { issue: await this.signPackage(unsigned, 'PUBLISHED', at), pending: false };
    } catch (err) {
      if (!(err instanceof ArtefactSigningUnavailableError)) throw err;
      this.logger.error(`prediction.modelcard.package.unsigned slug=${card.slug}: ${err.message}`);
      throw new ServiceUnavailableException(
        `The Sandbox model package of '${card.slug}' cannot be signed right now, so the card was not published. Try again later.`,
      );
    }
  }

  /** The WITHDRAWN package of `latest`, dated `at` and signed. Throws `ArtefactSigningUnavailableError`. */
  private signWithdrawal(latest: ModelCardPackage, at: Date): Promise<IssuePackageArgs> {
    const unsigned = {
      ...(JSON.parse(latest.document) as Record<string, unknown>),
      status: 'withdrawn',
      issuedAt: at.toISOString(),
    };
    return this.signPackage(unsigned, 'WITHDRAWN', at);
  }

  private async signPackage(
    unsigned: Record<string, unknown>,
    status: IssuePackageArgs['status'],
    at: Date,
  ): Promise<IssuePackageArgs> {
    const signed = await signSandboxModelPackage(unsigned, (payload) =>
      this.signingKey.signJws(payload),
    );
    return {
      status,
      document: JSON.stringify(signed),
      jcsSha256: signed.signature.jcs_sha256,
      kid: signed.signature.kid,
      issuedAt: at,
    };
  }

  /**
   * Fetch one card. The submitter, reviewers and admin get the full card;
   * everyone else, signed in or not, gets the public card (#591). Signing in
   * doesn't make a field any less public: anyone can register an account and
   * read a PUBLISHED card.
   */
  async getBySlug(
    slug: string,
    user?: CognitoAccessTokenPayload,
  ): Promise<ModelCardResponse | PublicModelCard> {
    const row = await this.findVisible(slug, user);
    const privileged =
      user !== undefined &&
      (row.submitterUserId === cognitoSubAsUuid(user.sub) || isModelCardReviewer(user));
    const card = await this.present(row, user, privileged);
    return privileged ? card : toPublicModelCard(card);
  }

  /**
   * The index of published model cards (#860), for harvesters. Every
   * PUBLISHED card (pages of 100), each with the declared datasets an
   * anonymous reader may see, read by the catalogue's own rule.
   */
  async modelIndex(baseUrl: string): Promise<ModelIndex> {
    const cards: ModelCardSummary[] = [];
    for (let page = 1; page <= 100; page += 1) {
      const res = await this.listPublished({ sort: 'name', page, limit: 100 });
      cards.push(...res.items);
      if (page >= res.totalPages) break;
    }
    const declared = new Map<string, string[]>();
    for (const card of cards) {
      const row = await this.repo.findBySlug(card.slug);
      declared.set(
        card.slug,
        (row?.datasetRefs ?? []).flatMap((r) => (r.datasetSlug ? [r.datasetSlug] : [])),
      );
    }
    const slugs = [...new Set([...declared.values()].flat())];
    const facts = slugs.length > 0 ? await this.catalog.referenceFacts(slugs) : new Map();
    const datasets = new Map(
      [...declared].map(([card, refs]) => [
        card,
        [...new Set(refs)].flatMap((slug) => {
          const known = facts.get(slug);
          return known ? [{ slug, name: known.name }] : [];
        }),
      ]),
    );
    return toModelIndex(cards, datasets, baseUrl);
  }

  /**
   * The published cards that declare a dataset (#820), for the dataset page.
   * A dataset the caller may not see answers 404, like the dataset itself:
   * otherwise the list would confirm that a private slug exists.
   */
  async listForDataset(
    datasetSlug: string,
    user?: CognitoAccessTokenPayload,
  ): Promise<ListModelCardsForDatasetResponse> {
    const facts = await this.catalog.referenceFacts([datasetSlug], user);
    if (!facts.has(datasetSlug)) {
      throw new NotFoundException(`dataset "${datasetSlug}" not found`);
    }
    return { items: await this.repo.findPublishedByDatasetSlug(datasetSlug) };
  }

  /**
   * The card with its datasets (#820): the declared ones as this caller may
   * see them, and those of its published results.
   *
   * A declared catalogue dataset the caller may not see is `WITHHELD` for the
   * public: role only. The submitter and the reviewers (`privileged`) keep
   * the slug they or the submitter typed, with no facts beside it.
   */
  private async present(
    row: ModelCardWithRefs,
    user: CognitoAccessTokenPayload | undefined,
    privileged: boolean,
  ): Promise<ModelCardResponse> {
    const performance = await this.evidence.performanceFor(row.id);
    const published = performance.entries.filter((e) => e.standing === 'PUBLISHED');
    const slugs = [
      ...row.datasetRefs.flatMap((r) => (r.datasetSlug ? [r.datasetSlug] : [])),
      ...published.map((e) => e.datasetSlug),
    ];
    const facts = slugs.length > 0 ? await this.catalog.referenceFacts(slugs, user) : new Map();

    const datasetRefs: ModelCardDatasetRef[] = row.datasetRefs.map((ref) => {
      const role = ref.role as ModelCardDatasetRole;
      if (ref.datasetSlug === null) {
        return {
          role,
          kind: 'EXTERNAL',
          datasetSlug: null,
          externalUrl: ref.externalUrl,
          externalName: ref.externalName,
          note: ref.note,
          manifestVersion: null,
          manifestSha256: ref.manifestSha256,
          dataset: null,
        };
      }
      const known = facts.get(ref.datasetSlug);
      if (!known && !privileged) {
        return {
          role,
          kind: 'WITHHELD',
          datasetSlug: null,
          externalUrl: null,
          externalName: null,
          note: null,
          manifestVersion: null,
          manifestSha256: null,
          dataset: null,
        };
      }
      return {
        role,
        kind: 'CATALOGUE',
        datasetSlug: ref.datasetSlug,
        externalUrl: null,
        externalName: null,
        note: ref.note,
        manifestVersion: ref.manifestVersion,
        manifestSha256: ref.manifestSha256,
        dataset: known ? publicFacts(known) : null,
      };
    });

    // One line per task: the newest published result speaks for it.
    const evaluatedOn: ModelCardEvaluatedOn[] = [];
    const seenTasks = new Set<string>();
    for (const entry of published) {
      if (seenTasks.has(entry.taskSlug)) continue;
      seenTasks.add(entry.taskSlug);
      const known = facts.get(entry.datasetSlug);
      evaluatedOn.push({
        taskSlug: entry.taskSlug,
        taskName: entry.taskName,
        datasetSlug: entry.datasetSlug,
        datasetVersion: entry.datasetVersion,
        dataset: known ? publicFacts(known) : null,
      });
    }

    return toModelCardResponse(row, { datasetRefs, evaluatedOn });
  }

  /**
   * The rows to store for the declared datasets (#820).
   *
   * A catalogue dataset must be one the submitter can see: a slug that does
   * not exist and one they may not see get the same refusal, so the form
   * cannot be used to find out which private slugs exist. Its current version
   * and manifest hash are pinned, unless the card already named this dataset,
   * in which case the pin taken then is kept: editing a note must not move
   * the version the model was declared against.
   */
  private async datasetRefArgs(
    refs: ReadonlyArray<ModelCardDatasetRefInput>,
    user: CognitoAccessTokenPayload,
    existing: ModelCardWithRefs['datasetRefs'],
  ): Promise<DatasetRefArgs[]> {
    const slugs = refs.flatMap((r) => (r.datasetSlug ? [r.datasetSlug] : []));
    const facts = slugs.length > 0 ? await this.catalog.referenceFacts(slugs, user) : new Map();
    const pinned = new Map(
      existing.flatMap((r) => (r.datasetSlug ? [[r.datasetSlug, r] as const] : [])),
    );
    const missing = slugs.filter((s) => !facts.has(s) && !pinned.has(s));
    if (missing.length > 0) {
      const unknownDatasets = [...new Set(missing)];
      throw new BadRequestException({
        message:
          `Not in the catalogue, or not visible to you: ${unknownDatasets.join(', ')}. ` +
          'For a dataset held elsewhere, give its web address and its name.',
        // For the form, which points at the rows concerned (#820).
        unknownDatasets,
      });
    }
    return refs.map((ref) => {
      if (ref.datasetSlug === undefined) {
        return {
          role: ref.role,
          datasetSlug: null,
          manifestVersion: null,
          // The provider's own hash of an external manifest (#586).
          manifestSha256: ref.manifestSha256 ?? null,
          externalUrl: ref.externalUrl ?? null,
          externalName: ref.externalName ?? null,
          note: ref.note ?? null,
        };
      }
      const before = pinned.get(ref.datasetSlug);
      const now: DatasetReferenceFacts | undefined = facts.get(ref.datasetSlug);
      return {
        role: ref.role,
        datasetSlug: ref.datasetSlug,
        manifestVersion: before ? before.manifestVersion : (now?.latestVersion ?? null),
        manifestSha256: before ? before.manifestSha256 : (now?.latestManifestSha256 ?? null),
        externalUrl: null,
        externalName: null,
        note: ref.note ?? null,
      };
    });
  }

  /**
   * The facts of the catalogue datasets a card declares, as an anonymous
   * reader sees them: the package is the same public document for everyone
   * (#586), so a dataset only some readers may see is not named in it.
   */
  private async anonymousDatasetFacts(
    row: ModelCardWithRefs,
  ): Promise<Map<string, DatasetReferenceFacts>> {
    const slugs = row.datasetRefs.flatMap((r) => (r.datasetSlug ? [r.datasetSlug] : []));
    // Sovereignty is derived from the training datasets' terms, read from
    // the manifest version the card pins, as the package does (#586).
    const pinned = new Map<string, string | null>();
    for (const r of row.datasetRefs) {
      if (r.role === 'TRAINING' && r.datasetSlug && !pinned.has(r.datasetSlug)) {
        pinned.set(r.datasetSlug, r.manifestVersion);
      }
    }
    return slugs.length > 0 ? this.catalog.referenceFacts(slugs, undefined, pinned) : new Map();
  }

  /**
   * An I/O contract taken from an evaluation task must name a task that
   * exists (#586). A slug that does not is a 400, like an unknown dataset.
   */
  private async checkIoSchema(io: ModelCardIoSchema | null | undefined): Promise<void> {
    if (io?.kind !== 'task') return;
    if (!(await this.evidence.taskExists(io.taskSlug))) {
      throw new BadRequestException({
        message: `No evaluation task '${io.taskSlug}' to take the I/O contract from`,
        // For the form, which points at the field concerned (#586).
        unknownEvaluationTask: io.taskSlug,
      });
    }
  }

  /**
   * Public model catalogue (#591, Y.3176 Discover). PUBLISHED cards only,
   * for every caller — the list is a discovery surface, not a workspace.
   */
  async listPublished(query: ListModelCardsQuery): Promise<ListModelCardsResponse> {
    const { rows, total } = await this.repo.searchPublished({
      q: query.q,
      modelClass: query.modelClass,
      jurisdiction: query.jurisdiction,
      sort: query.sort,
      offset: (query.page - 1) * query.limit,
      limit: query.limit,
    });
    return {
      items: rows,
      total,
      page: query.page,
      pageSize: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
    };
  }

  /**
   * An anonymous caller sees PUBLISHED cards only (#591). A PUBLISHED or
   * WITHDRAWN card is readable by anyone signed in: a card that was once
   * public stays on the record, with its status saying it was withdrawn.
   * DRAFT and SUBMITTED cards are readable only by the submitter and
   * reviewers. Everyone else gets the same 404 as a missing slug, so an
   * unpublished card's existence doesn't leak.
   */
  private async findVisible(
    slug: string,
    user?: CognitoAccessTokenPayload,
  ): Promise<ModelCardWithRefs> {
    const row = await this.repo.findBySlug(slug);
    // The rule is `modelCardVisibleTo` in @oci/shared-types, which the
    // evaluation module also applies before naming a linked card (#587).
    const visible =
      row !== null &&
      modelCardVisibleTo(row.status, {
        isSignedIn: user !== undefined,
        isSubmitter: user !== undefined && row.submitterUserId === cognitoSubAsUuid(user.sub),
        isReviewer: user !== undefined && isModelCardReviewer(user),
      });
    if (!row || !visible) throw new NotFoundException(`Model card '${slug}' not found`);
    return row;
  }
}

/** The catalogue's facts without the manifest hash, which only the pin needs. */
function publicFacts(facts: DatasetReferenceFacts): ModelCardDatasetFacts {
  return {
    name: facts.name,
    modalities: facts.modalities,
    formats: facts.formats,
    licence: facts.licence,
    latestVersion: facts.latestVersion,
  };
}

/**
 * The public origin the package names itself under (#586). Configuration,
 * never the request's Host header: the package hash written when a card is
 * published must be the hash of the package served afterwards, whoever asks.
 */
function packageOrigin(): string {
  const configured = process.env.OCI_API_URL?.trim();
  const origin = configured || `http://localhost:${process.env.PORT ?? 3000}`;
  return origin.replace(/\/+$/, '');
}

/** The payload of `modelcard.package.issued`. */
function packageIssuedPayload(slug: string, issued: ModelCardPackage): Record<string, unknown> {
  return {
    slug,
    packageId: issued.id,
    status: issued.status,
    packageProfile: SANDBOX_MODEL_PACKAGE_PROFILE,
    jcsSha256: issued.jcsSha256,
    kid: issued.kid,
    issuedAt: issued.issuedAt.toISOString(),
  };
}

function packageGapLabel(gap: ModelCardPackageGap): string {
  switch (gap) {
    case 'artefactRef':
      return 'an artefact reference';
    case 'licence':
      return 'a licence';
    case 'imageDigest':
      return 'an image digest (a linked result ran a container)';
    case 'imageDigestUnmatched':
      return 'the image digest of a linked result that ran a container (the card names another image)';
  }
}

function packageGapsConflict(
  slug: string,
  gaps: ReadonlyArray<ModelCardPackageGap>,
): ConflictException {
  const labels = gaps.map(packageGapLabel);
  const named =
    labels.length > 1 ? `${labels.slice(0, -1).join(', ')} and ${labels.at(-1)}` : labels.join('');
  return new ConflictException({
    message: `Model card '${slug}' cannot be published: its Sandbox model package needs ${named}. Return it to DRAFT for the submitter to add them.`,
    missingPackageFields: [...gaps],
  });
}

function isModelCardReviewer(user: CognitoAccessTokenPayload): boolean {
  return isModelCardReviewerGroups((user['cognito:groups'] ?? []) as string[]);
}

/** The fields an update names, for the audit payload: names only, never values. */
function changedFields(body: UpdateModelCardRequest): string[] {
  return Object.keys(body).sort();
}
