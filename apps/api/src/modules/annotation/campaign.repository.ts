import { Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma.service.js';
import type {
  AnnotationCampaign,
  AnnotationCampaignInstructions,
  AnnotationToolIntegration,
  CampaignOutputLicense as PrismaOutputLicense,
  CampaignStatus as PrismaStatus,
  CampaignTaskKind as PrismaTaskKind,
} from '@oci/database';
import type { CampaignWorkflowConfig } from '@oci/shared-types';

/**
 * Phase B.A.1 — Campaign repository. Only the create + read paths the
 * first scaffold needs. Workflow transitions land with sub-epic #215.
 */
@Injectable()
export class CampaignRepository {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async findBySlug(
    slug: string,
  ): Promise<(AnnotationCampaign & { toolIntegration: AnnotationToolIntegration }) | null> {
    return this.prisma.client.annotationCampaign.findUnique({
      where: { slug },
      include: { toolIntegration: true },
    });
  }

  /**
   * What the machine-readable definition of a campaign names (#822): the
   * campaign, its tool and version, its dataset and the pinned manifest.
   */
  findForDefinition(slug: string) {
    return this.prisma.client.annotationCampaign.findUnique({
      where: { slug },
      include: {
        toolIntegration: { select: { name: true, vendor: true } },
        toolVersion: { select: { version: true } },
        dataset: { select: { slug: true, name: true } },
        manifestVersion: { select: { version: true, croissantHash: true } },
      },
    });
  }

  async listRecent(limit = 25): Promise<AnnotationCampaign[]> {
    return this.prisma.client.annotationCampaign.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  async countAll(): Promise<number> {
    return this.prisma.client.annotationCampaign.count();
  }

  async findToolIntegrationById(id: string): Promise<AnnotationToolIntegration | null> {
    return this.prisma.client.annotationToolIntegration.findUnique({ where: { id } });
  }

  /**
   * Look up a campaign by UUID. Used by the slice-3 decision-box
   * predicate (#215) which only has `task.campaignId` in hand and
   * can't reach through `findBySlug`.
   */
  async findById(id: string): Promise<AnnotationCampaign | null> {
    return this.prisma.client.annotationCampaign.findUnique({ where: { id } });
  }

  /**
   * Look up the modality labels denormalised on the Dataset row (#247).
   * Used by the campaign-create guard to reject incompatible
   * (modality × taskKind) combos with a 400 — mirrors the form's
   * disabled-radios behaviour for defence in depth.
   *
   * Returns null when the dataset id doesn't exist (the caller then
   * surfaces its own 400 — a typo'd dataset id should fail cleanly
   * before tripping a deferred FK violation at INSERT). An empty
   * `modalities` array (host hasn't declared) is a legitimate value
   * and is treated as "allow all task kinds" in the guard.
   */
  async findDatasetModalities(
    datasetId: string,
  ): Promise<{ id: string; slug: string; modalities: string[] } | null> {
    const ds = await this.prisma.client.dataset.findUnique({
      where: { id: datasetId },
      select: { id: true, slug: true, modalities: true },
    });
    if (!ds) return null;
    return {
      id: ds.id,
      slug: ds.slug,
      modalities: ds.modalities ?? [],
    };
  }

  /**
   * Licensing context for a dataset — the campaign output-license
   * picker (#235, ADR-0012 Decision 3) needs the dataset's access
   * tier (to pick the default) and commercial-use terms (to
   * validate the chosen license). Soft-FK lookup matching the
   * existing `findDatasetModalities` pattern.
   */
  async findDatasetLicenseContext(
    datasetId: string,
  ): Promise<{ accessTier: string; commercialUseTerms: string } | null> {
    const ds = await this.prisma.client.dataset.findUnique({
      where: { id: datasetId },
      select: { accessTier: true, commercialUseTerms: true },
    });
    if (!ds) return null;
    return {
      accessTier: ds.accessTier,
      commercialUseTerms: ds.commercialUseTerms,
    };
  }

  async listActiveToolIntegrations(): Promise<AnnotationToolIntegration[]> {
    return this.prisma.client.annotationToolIntegration.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  /**
   * Resolve a catalog DatasetVersion by id (ADR-0016 Decision 1). Direct
   * cross-schema read, matching the `findDatasetModalities` soft-lookup
   * pattern — the annotation module does not inject CatalogService.
   */
  async findDatasetVersion(
    id: string,
  ): Promise<{ id: string; datasetId: string; version: string } | null> {
    return this.prisma.client.datasetVersion.findUnique({
      where: { id },
      select: { id: true, datasetId: true, version: true },
    });
  }

  /** The dataset's latest published version, used to default-pin a campaign
   * (ADR-0016 Decision 5). Null when the dataset has no published version. */
  async findLatestDatasetVersion(
    datasetId: string,
  ): Promise<{ id: string; datasetId: string; version: string } | null> {
    return this.prisma.client.datasetVersion.findFirst({
      where: { datasetId },
      orderBy: { publishedAt: 'desc' },
      select: { id: true, datasetId: true, version: true },
    });
  }

  /**
   * The platform-hosted image files of one dataset version (#646):
   * bytes in our bucket, upload complete, PNG or JPEG. Ordered by
   * storage key so a `limit` takes a stable slice. The key is read only
   * to filter and order; a task stores the distribution id.
   */
  async findHostedImages(
    datasetVersionId: string,
  ): Promise<Array<{ id: string; s3Key: string; contentType: string; requiresAccess: boolean }>> {
    const rows = await this.prisma.client.distribution.findMany({
      where: {
        datasetVersionId,
        storageBackend: 'S3',
        uploadStatus: 'READY',
        contentType: { in: [...HOSTED_IMAGE_TYPES] },
        s3Key: { not: null },
        s3Bucket: { not: null },
      },
      select: { id: true, s3Key: true, contentType: true, requiresAccess: true },
      // Stable order only; the caller sorts by file name.
      orderBy: { s3Key: 'asc' },
    });
    return rows.flatMap((r) =>
      r.s3Key
        ? [
            {
              id: r.id,
              s3Key: r.s3Key,
              contentType: r.contentType,
              requiresAccess: r.requiresAccess,
            },
          ]
        : [],
    );
  }

  /**
   * The hosted image file a `file:<distribution id>` sample reference
   * points at (#646), within the campaign's pinned version. Null when
   * the id is not a hosted PNG / JPEG of that version.
   */
  async findHostedImageFile(
    datasetVersionId: string,
    distributionId: string,
  ): Promise<{ s3Bucket: string; s3Key: string; contentType: string } | null> {
    const row = await this.prisma.client.distribution.findFirst({
      where: {
        id: distributionId,
        datasetVersionId,
        storageBackend: 'S3',
        uploadStatus: 'READY',
        contentType: { in: [...HOSTED_IMAGE_TYPES] },
      },
      select: { s3Bucket: true, s3Key: true, contentType: true },
    });
    if (!row?.s3Bucket || !row.s3Key) return null;
    return { s3Bucket: row.s3Bucket, s3Key: row.s3Key, contentType: row.contentType };
  }

  async create(args: {
    slug: string;
    name: string;
    description: string | null;
    taskKind: PrismaTaskKind;
    datasetId: string;
    manifestVersionId: string | null;
    toolIntegrationId: string;
    outputLicense: PrismaOutputLicense;
    workflowConfig: CampaignWorkflowConfig | { nAnnotators: number };
    createdById: string;
  }): Promise<AnnotationCampaign & { toolIntegration: AnnotationToolIntegration }> {
    return this.prisma.client.annotationCampaign.create({
      data: {
        slug: args.slug,
        name: args.name,
        description: args.description,
        status: 'DRAFT' as PrismaStatus,
        taskKind: args.taskKind,
        datasetId: args.datasetId,
        manifestVersionId: args.manifestVersionId,
        toolIntegrationId: args.toolIntegrationId,
        outputLicense: args.outputLicense,
        workflowConfig: args.workflowConfig,
        createdById: args.createdById,
      },
      include: { toolIntegration: true },
    });
  }

  /**
   * Look up an instructions row by (campaignId, version). Used by the
   * publish path's idempotent re-publish check (#230).
   */
  async findInstructionsByVersion(
    campaignId: string,
    version: string,
  ): Promise<AnnotationCampaignInstructions | null> {
    return this.prisma.client.annotationCampaignInstructions.findUnique({
      where: { campaignId_version: { campaignId, version } },
    });
  }

  async listInstructionsHistory(
    campaignId: string,
    limit = 20,
  ): Promise<AnnotationCampaignInstructions[]> {
    return this.prisma.client.annotationCampaignInstructions.findMany({
      where: { campaignId },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
  }

  /**
   * Idempotent publish: insert the row if (campaignId, version) is
   * new, then advance the campaign's `currentInstructionsVersion`
   * pointer. Returns the persisted row and a `created` flag so the
   * caller can distinguish a fresh publish from a no-op republish.
   *
   * With `baseVersion` set (null included), the pointer only moves if
   * it still equals `baseVersion`; otherwise nothing is written and the
   * current pointer is returned as `staleCurrentVersion`. The guarded
   * UPDATE re-checks its WHERE after any concurrent commit, so two
   * editors racing from the same base can't both win.
   */
  async publishInstructions(args: {
    campaignId: string;
    version: string;
    markdownBody: string;
    mediaUrls: unknown;
    createdById: string;
    baseVersion?: string | null;
  }): Promise<
    | { row: AnnotationCampaignInstructions; created: boolean }
    | { staleCurrentVersion: string | null }
  > {
    return this.prisma.client.$transaction(async (tx) => {
      if (args.baseVersion !== undefined) {
        const moved = await tx.annotationCampaign.updateMany({
          where: { id: args.campaignId, currentInstructionsVersion: args.baseVersion },
          data: { currentInstructionsVersion: args.version },
        });
        if (moved.count === 0) {
          const now = await tx.annotationCampaign.findUnique({
            where: { id: args.campaignId },
            select: { currentInstructionsVersion: true },
          });
          return { staleCurrentVersion: now?.currentInstructionsVersion ?? null };
        }
      }
      const existing = await tx.annotationCampaignInstructions.findUnique({
        where: { campaignId_version: { campaignId: args.campaignId, version: args.version } },
      });
      let row = existing;
      const created = !existing;
      if (!existing) {
        row = await tx.annotationCampaignInstructions.create({
          data: {
            campaignId: args.campaignId,
            version: args.version,
            markdownBody: args.markdownBody,
            // Prisma typings for JSON column accept JsonValue; cast here
            // since the caller validates the shape via Zod.
            mediaUrls: args.mediaUrls as never,
            createdById: args.createdById,
          },
        });
      }
      if (args.baseVersion === undefined) {
        await tx.annotationCampaign.update({
          where: { id: args.campaignId },
          data: { currentInstructionsVersion: args.version },
        });
      }
      return { row: row!, created };
    });
  }

  /**
   * Transition the row to a new status, conditionally stamping
   * `startedAt` / `completedAt`. The caller (service) is responsible
   * for the state-machine guard; this repo just persists.
   */
  async updateStatus(args: {
    id: string;
    nextStatus: PrismaStatus;
    stampStartedAt?: boolean;
    stampCompletedAt?: boolean;
  }): Promise<AnnotationCampaign & { toolIntegration: AnnotationToolIntegration }> {
    const now = new Date();
    return this.prisma.client.annotationCampaign.update({
      where: { id: args.id },
      data: {
        status: args.nextStatus,
        ...(args.stampStartedAt ? { startedAt: now } : {}),
        ...(args.stampCompletedAt ? { completedAt: now } : {}),
      },
      include: { toolIntegration: true },
    });
  }
}

/** Image types `tasks/from-dataset` makes one task per file of (#646). */
export const HOSTED_IMAGE_TYPES = ['image/png', 'image/jpeg'] as const;
