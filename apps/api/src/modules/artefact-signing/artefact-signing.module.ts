import { Module } from '@nestjs/common';
import { ArtefactSigningKeyService } from './artefact-signing-key.service.js';

/**
 * The platform's ES256 key for signed artefacts (#586, ADR-0023 D6). Imported
 * by the module that signs (prediction, for the Sandbox model package) and by
 * the one serving `/.well-known/jwks.json` (passport-issuer). One instance per
 * app, so the JWKS and the signer always name the same key.
 */
@Module({
  providers: [ArtefactSigningKeyService],
  exports: [ArtefactSigningKeyService],
})
export class ArtefactSigningModule {}
