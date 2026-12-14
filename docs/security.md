# Security baseline

Security is non-negotiable for this platform. It handles regulator-facing assessment artefacts
and (over time) federated health data. This page is the operating contract.

## Identity & access

- **Cognito** is the only IdP. No application-level passwords, no per-app secrets, no API keys.
- **MFA** is optional in dev/int; **required** for `admin`, `regulator`, `supervisor` roles in prod.
- **Cognito advanced security (PLUS)** is enabled in prod for compromised-credential and adaptive risk checks.
- **JWT verification** uses `aws-jwt-verify` (JWKS-backed). All API endpoints require a valid Cognito JWT except `/health` and `/docs` (the latter only enabled in dev).
- **Roles via Cognito groups**: `admin`, `host`, `participant`, `annotator`, `reviewer`, `supervisor`, `regulator`. No application-defined role tables.
- **Web sessions** ([ADR-0027](./adr/0027-web-session-lasts-while-in-use.md)): access tokens last 60 minutes and the web app renews them while the user is active. A session ends after the environment's idle limit (2 hours in dev, 30 minutes in int/prod) and in any case 12 hours after sign-in. Access and refresh tokens stay in the encrypted, `HttpOnly` session cookie; no token is sent to the browser in a page, a component prop or `/api/auth/session`. Server code reads the access token only through `sessionAccessToken()`.
- **GitHub Actions** authenticate to AWS via **OIDC**, never via long-lived keys.

## Data protection

- **At rest**: KMS-CMK encryption on Aurora and S3. Each environment has its own CMK, keys auto-rotate annually.
- **In transit**: TLS 1.3 only at the ALB (security policy `ELBSecurityPolicy-TLS13-1-2-2021-06`). Port 80 redirects to 443; no plaintext path. No TLS 1.0/1.1/1.2 fallback. (CloudFront retired in ADR-0001 — request path is now ALB direct.)
- **S3 buckets**: `BlockPublicAccess.BLOCK_ALL` + `enforceSSL: true` + `BUCKET_OWNER_ENFORCED` ownership + versioning. Prod artifact bucket has **Object Lock** enabled (compliance mode for assessment reports).
- **Aurora**: not publicly accessible, in private isolated subnets, IAM database auth enabled, audit logging exported to CloudWatch.

## Network

- 3 AZs, public subnets only host the ALB; everything else is private.
- WAFv2 attached to the ALB in int/prod with **AWSManagedRulesCommonRuleSet**, **KnownBadInputs**, **AmazonIpReputationList**.
- One override (#736): the core rule set's `SizeRestrictions_BODY` (blocks bodies over 8 KB) is set to **Count**, for the whole web ACL. Manifests, predictions files, annotation results, server actions and DocuSeal signing all send larger bodies through the same ALB. The body limits are enforced by the origins instead, each written down and tested: the API per route (1 MiB by default, 10 MiB for predictions, 8 MiB for a manifest; see [api-reference.md](for-developers/api-reference.md#request-size-limits)) and Next.js server actions at 1 MiB. On an ALB the WAF inspects only the first 8 KB of a body, so the core rule set's body rules (cross-site scripting, LFI, RFI, SSRF) do not see what follows; input validation (Zod) and parameterised queries (Prisma) remain the controls for it. The cookie, query-string and URI-path size rules keep blocking. A CDK test pins this for every environment with the WAF on.
- VPC flow logs to CloudWatch (REJECT in dev/int, ALL in prod).
- Outbound requests on a caller's behalf (#631): `POST /v2/verify` is public and fetches artefacts and key sets from issuers, so it is the one route that could be used for server-side request forgery. It fetches only from the origins in `TRUSTED_ARTEFACT_ISSUERS` (default: this platform and the AI for Good challenge platform), never from a URL the caller's document names. A caller's `url` must be `https:` and on one of those origins. Every request has a 5 s budget and a 1 MB body cap, and redirects are followed only within the same origin. The route has its own limit of 10 requests a minute per client IP. The client IP is the first public address in `X-Forwarded-For` counted from the load balancer's end (skipping private addresses and `TRUSTED_PROXY_IPS`, the NAT gateways the web app calls the API through), so a forged header can't reset the limit. No limit yet applies to the API as a whole (#614).

## Code & supply chain

Every PR runs:

1. **ESLint** with `eslint-plugin-security`
2. **TypeScript strict mode** (errors, no `any` without explicit suppression)
3. **Vitest** unit & integration tests
4. **Trivy filesystem scan** for vulnerable dependencies (`CRITICAL`, `HIGH`)
5. **Gitleaks** for committed secrets
6. **CycloneDX SBOM** generation, uploaded as artifact

Every Docker image build runs:

- **Trivy image scan** (CRITICAL/HIGH must be 0; build fails otherwise)
- Distroless Node 20 base image (no shell, no package manager — minimal CVE surface)

`Dependabot` (configured in `.github/dependabot.yml`) opens PRs weekly for npm + GHA + Docker.

## Secrets management

- **No secrets in `.env` files in the repo**. `.env.example` files document keys; real values for dev/int/prod are stored in **AWS Secrets Manager** (one secret per env per service) and read at runtime by the application via IAM role.
- **`.env.local`** is git-ignored and only used for local dev.
- Cognito client IDs and Cognito region are NOT secrets — they're public.

## Logging & audit

- Structured JSON logs (pino) → CloudWatch with environment-specific retention (1mo dev, 6mo prod).
- All write operations on `identity`, `prediction`, `reporting` modules emit an `AuditEvent` to a dedicated audit log group (Phase D — fed by the `reporting` audit-trail module).
- ALB access logs to S3 (intelligent tiering, 90-day retention dev / 1-year prod). WAF logs to CloudWatch in int/prod.

## Incident response

- Alarms → SNS → email + (Phase A2) PagerDuty rotation.
- Runbooks in [`docs/runbooks/`](./runbooks/).
- Quarterly Security Hub remediation cadence (continued from the legacy OCI eval platform).

## What you must NOT do

- Don't disable `BlockPublicAccess` on S3 buckets, ever.
- Don't run certbot on a host (current eval platform pattern); use ACM via CDK.
- Don't store AWS credentials in `.env`. The current eval platform's history of AWS credential expiration issues comes from this anti-pattern.
- Don't commit Cognito user-pool IDs or client IDs into hard-coded source — pull from CDK outputs / SSM at runtime.
- Don't bump major versions of `next`, `nestjs`, `prisma`, `aws-cdk-lib` without an ADR.

## Threat model

We track an STRIDE-style threat model at `docs/security-threat-model.md` _(Phase A1 deliverable — not yet written)_.

## Standards alignment

- ISO/IEC 27001 control framework (Phase E target — formal audit)
- NIST 800-53 Moderate baseline as engineering reference
- GDPR — data residency in EU; access logs; right-to-erase via Cognito + Prisma soft-delete
- HIPAA — applicable when partners onboard PHI; baseline controls already cover most §164.312 requirements
