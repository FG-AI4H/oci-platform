import { Module } from '@nestjs/common';
import { FETCH_IMPL } from './artefact-fetcher.js';
import { IssuerJwksService, NOW } from './issuer-jwks.service.js';
import { VERIFY_CONFIG, loadVerifyConfig } from './verify.config.js';
import { VerifyController } from './verify.controller.js';
import { VerifyService } from './verify.service.js';

/**
 * Verify signed Sandbox artefacts (#631): `POST /v2/verify`. No database; the
 * only state is the issuers' key sets, cached in memory.
 */
@Module({
  controllers: [VerifyController],
  providers: [
    { provide: VERIFY_CONFIG, useFactory: () => loadVerifyConfig() },
    { provide: FETCH_IMPL, useValue: globalThis.fetch.bind(globalThis) },
    { provide: NOW, useValue: () => Date.now() },
    IssuerJwksService,
    VerifyService,
  ],
})
export class VerifyModule {}
