import { Body, Controller, Header, HttpCode, Inject, Post, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import {
  VerifyArtefactRequestSchema,
  type VerifyArtefactRequest,
  type VerifyArtefactResult,
} from '@oci/shared-types';
import { clientIp } from '../../common/http/client-ip.js';
import { ZodPipe } from '../catalog/dto/zod-pipe.js';
import { VerifyService } from './verify.service.js';

/** Verifications per client IP per minute. Each can make up to three requests to an issuer. */
export const VERIFY_LIMIT_PER_MINUTE = 10;

/**
 * `POST /v2/verify` — public, no sign-in (#631).
 *
 * Rate limited per client IP with its own guard: no limit applies to the API
 * as a whole yet (#614). The client IP is the one our own proxies recorded
 * (`clientIp`), not the leftmost `X-Forwarded-For` entry a caller can write.
 */
@ApiTags('verify')
@Controller({ path: 'verify', version: '2' })
@UseGuards(ThrottlerGuard)
export class VerifyController {
  constructor(@Inject(VerifyService) private readonly service: VerifyService) {}

  @Post()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Throttle({
    default: {
      limit: VERIFY_LIMIT_PER_MINUTE,
      ttl: 60_000,
      getTracker: (req: Record<string, unknown>) =>
        clientIp(req as { ip?: string; ips?: string[] }),
    },
  })
  @ApiOperation({
    summary: 'Verify a signed model package or results snapshot',
    description:
      'Send the artefact as { document } or point to it with { url } on a trusted issuer origin. The signature is checked against the issuer key set (from the origin of the document id), and the issuer is asked whether the artefact has been withdrawn. Anonymous; 10 requests per minute per IP.',
  })
  @ApiOkResponse({ description: 'VerifyArtefactResult: valid, revoked, issuer, pins, reasons.' })
  verify(
    @Body(new ZodPipe(VerifyArtefactRequestSchema)) body: VerifyArtefactRequest,
  ): Promise<VerifyArtefactResult> {
    return this.service.verify(body);
  }
}
