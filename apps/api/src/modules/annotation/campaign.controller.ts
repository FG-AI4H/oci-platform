import { Body, Controller, Get, Header, Inject, Param, Post, Req, UseGuards } from '@nestjs/common';
import { requestBaseUrl, type RequestLike } from '../../common/http/request-base-url.js';
import { ApiBearerAuth, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CampaignSlugSchema,
  CreateCampaignRequestSchema,
  TransitionCampaignRequestSchema,
  type CampaignSlug,
  type CreateCampaignRequest,
  type TransitionCampaignRequest,
} from '@oci/shared-types';
import type { CognitoAccessTokenPayload } from 'aws-jwt-verify/jwt-model';
import { CognitoJwtGuard, CurrentUser } from '../../auth/cognito-jwt.guard.js';
import { ZodPipe } from './dto/zod-pipe.js';
import { AnnotationRoles, AnnotationRolesGuard } from './roles.guard.js';
import { CampaignService } from './campaign.service.js';

/**
 * `/v2/annotation/campaigns` — Phase B.A.1 scaffold (ADR-0006 + 0007 +
 * 0008 + 0009 + 0010 + 0011 + 0012).
 *
 * Auth model:
 *   - GET endpoints: any authenticated user. Visibility filtering by
 *     campaign-membership (annotator / reviewer / supervisor / manager)
 *     lands when role-Visa scope is wired into the queue endpoints in
 *     sub-epic #215. Until then a flat read.
 *   - POST: requires `campaign-manager` (or `admin`). Visa-backed
 *     `AnnotationRole` check replaces the Cognito-group check once
 *     ADR-0003's Visa issuer is wired (sub-epic #234 covers the
 *     pre-campaign-join agreement; #126/#127 already shipped the Visa
 *     infrastructure).
 */
@ApiTags('annotation')
@Controller({ path: 'annotation/campaigns', version: '2' })
export class CampaignController {
  constructor(@Inject(CampaignService) private readonly campaigns: CampaignService) {}

  @Get()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List recent annotation campaigns' })
  @ApiOkResponse({ description: 'Page of campaign summaries.' })
  @UseGuards(CognitoJwtGuard)
  list() {
    return this.campaigns.list();
  }

  /**
   * The campaign as a machine-readable definition (#822): a Croissant Tasks
   * `TaskProblem` with its annotation procedure in Croissant RAI terms. Same
   * read rule as the detail below. No reader identity, no answer.
   */
  @Get(':slug/task.jsonld')
  @ApiBearerAuth()
  @Header('Content-Type', 'application/ld+json; charset=utf-8')
  @ApiOperation({ summary: 'A campaign as a Croissant Tasks TaskProblem (#822)' })
  @ApiOkResponse({ description: 'JSON-LD `croissant:TaskProblem` with RAI annotation properties.' })
  @UseGuards(CognitoJwtGuard)
  definition(
    @Param('slug', new ZodPipe(CampaignSlugSchema)) slug: CampaignSlug,
    @Req() req: RequestLike,
  ) {
    return this.campaigns.definition(slug, requestBaseUrl(req));
  }

  @Get(':slug')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get a campaign detail by slug' })
  @ApiOkResponse({ description: 'Full campaign detail including tool-integration summary.' })
  @UseGuards(CognitoJwtGuard)
  detail(@Param('slug', new ZodPipe(CampaignSlugSchema)) slug: CampaignSlug) {
    return this.campaigns.detail(slug);
  }

  @Post()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Create a draft annotation campaign (campaign-manager only)' })
  @UseGuards(CognitoJwtGuard, AnnotationRolesGuard)
  @AnnotationRoles('campaign-manager')
  create(
    @Body(new ZodPipe(CreateCampaignRequestSchema)) body: CreateCampaignRequest,
    @CurrentUser() user: CognitoAccessTokenPayload,
  ) {
    return this.campaigns.create(body, user);
  }

  /**
   * Drive the campaign lifecycle state machine (#215, slice 1).
   * Returns the updated campaign detail; rejects illegal transitions
   * with 400 and missing-reason requirements with 400.
   */
  @Post(':slug/transitions')
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Transition a campaign through its lifecycle (campaign-manager only)',
    description:
      'Allowed actions: mark-ready, revert-to-draft, start, complete, archive. The reason field is required for revert-to-draft and for archive from RUNNING.',
  })
  @UseGuards(CognitoJwtGuard, AnnotationRolesGuard)
  @AnnotationRoles('campaign-manager')
  transition(
    @Param('slug', new ZodPipe(CampaignSlugSchema)) slug: CampaignSlug,
    @Body(new ZodPipe(TransitionCampaignRequestSchema)) body: TransitionCampaignRequest,
    @CurrentUser() user: CognitoAccessTokenPayload,
  ) {
    return this.campaigns.transition(slug, body.action, body.reason, user);
  }
}
