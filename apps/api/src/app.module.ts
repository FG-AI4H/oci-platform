import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TerminusModule } from '@nestjs/terminus';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from './auth/auth.module.js';
import { AnnotationModule } from './modules/annotation/annotation.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { ConsentModule } from './modules/consent/consent.module.js';
import { DuaSigningModule } from './modules/dua-signing/dua-signing.module.js';
import { DiscoveryModule } from './modules/discovery/discovery.module.js';
import { DuaTemplateModule } from './modules/dua-template/dua-template.module.js';
import { EvaluationModule } from './modules/evaluation/evaluation.module.js';
import { RemoteCatalogModule } from './modules/remote-catalog/remote-catalog.module.js';
import { AccessRequestModule } from './modules/access-request/access-request.module.js';
import { CertificationModule } from './modules/certification/certification.module.js';
import { IdentityAdminModule } from './modules/identity-admin/identity-admin.module.js';
import { IntendedUseModule } from './modules/intended-use/intended-use.module.js';
import { OrcidLinkModule } from './modules/orcid-link/orcid-link.module.js';
import { PassportIssuerModule } from './modules/passport-issuer/passport-issuer.module.js';
import { PassportModule } from './modules/passport/passport.module.js';
import { PlatformSettingsModule } from './modules/platform-settings/platform-settings.module.js';
import { PolicyAcceptanceModule } from './modules/policy-acceptance/policy-acceptance.module.js';
import { PreferencesModule } from './modules/preferences/preferences.module.js';
import { RenewalModule } from './modules/renewal/renewal.module.js';
import { StorageModule } from './modules/storage/storage.module.js';
import { PredictionModule } from './modules/prediction/prediction.module.js';
import { ToolsetModule } from './modules/toolset/toolset.module.js';
import { ReportingModule } from './modules/reporting/reporting.module.js';
import { UseCaseModule } from './modules/use-case/use-case.module.js';
import { VerifyModule } from './modules/verify/verify.module.js';
import { HealthController } from './health.controller.js';
import { MeController } from './me/me.controller.js';

@Module({
  imports: [
    // .env.local first (developer overrides), then .env (defaults). In
    // CI / prod the env is injected by the task definition / runner;
    // these files don't exist there and the loader silently no-ops.
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: ['.env.local', '.env'],
    }),
    TerminusModule,
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 100 }]),
    AuthModule,
    AuditModule,
    AnnotationModule,
    CatalogModule,
    ConsentModule,
    DiscoveryModule,
    DuaTemplateModule,
    DuaSigningModule,
    RemoteCatalogModule,
    AccessRequestModule,
    StorageModule,
    PreferencesModule,
    CertificationModule,
    IdentityAdminModule,
    IntendedUseModule,
    OrcidLinkModule,
    PassportModule,
    PassportIssuerModule,
    PlatformSettingsModule,
    PolicyAcceptanceModule,
    RenewalModule,
    // Phase C: both halves now exist — prediction (model cards + IUS on
    // submission, #260) and evaluation (scoring, ADR-0017).
    PredictionModule,
    ToolsetModule,
    ReportingModule,
    UseCaseModule,
    EvaluationModule,
    // Verify signed Sandbox artefacts, public (#631).
    VerifyModule,
    // Phase D: ReportingModule
  ],
  controllers: [HealthController, MeController],
})
export class AppModule {}
