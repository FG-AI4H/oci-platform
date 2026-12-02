# =============================================================================
# OCI Platform — apps/migrate Dockerfile
# Tiny one-shot container that runs `prisma migrate deploy` against the
# environment's Aurora cluster. Launched by CI as a Fargate one-shot task in
# the same VPC + subnet group as the API, so it can reach the
# VPC-private DB without the runner ever touching it.
#
# Build context: monorepo root.
#   Build: docker buildx build -f apps/migrate/Dockerfile -t oci-migrate .
#
# DATABASE_URL is supplied by the launching task definition (CDK
# `MigrateTaskDef` in api-stack.ts). prisma migrate deploy is idempotent —
# re-runs that find no pending migrations exit zero immediately.
# =============================================================================

FROM node:24-alpine
WORKDIR /app

# Patch the base image's Alpine packages before anything else. The deploy
# image scan fails on HIGH findings in the base layer that Alpine has
# already fixed ahead of a node:24-alpine rebuild: OpenSSL 3.5.7-r0
# (CVE-2026-14456, #479) and busybox 1.37.0-r31 (CVE-2026-140044, #851).
# Upgrading every installed package picks up such fixes as soon as the
# Alpine repository has them, instead of naming each package in turn.
RUN apk --no-cache upgrade

# Bring just enough to run prisma migrate deploy:
#   - schema.prisma          (declares the datasource + previewFeatures)
#   - prisma/migrations/     (the SQL to apply, lock file)
#   - a minimal package.json that pins the prisma CLI version, kept in
#     sync with packages/database/package.json's prisma dependency.
COPY apps/migrate/package.json ./package.json
COPY apps/migrate/entrypoint.sh ./entrypoint.sh
COPY apps/migrate/prisma.config.ts ./prisma.config.ts
COPY apps/migrate/upload-fixtures.mjs ./upload-fixtures.mjs
# Seed profiles (#644): the readiness check run before a profile is
# replayed, and the one-off reset of a profile's objects. Both do nothing
# unless the task is launched with OCI_SEED_PROFILES / OCI_SEED_RESET.
COPY apps/migrate/seed-profile-check.mjs ./seed-profile-check.mjs
COPY apps/migrate/reset-profile.mjs ./reset-profile.mjs
# One-off statements (#739): the runner and the reviewed statements it may
# run. Nothing runs unless the task is launched with OCI_SQL_STATEMENT.
COPY apps/migrate/run-statement.mjs ./run-statement.mjs
COPY apps/migrate/statements ./statements
COPY packages/database/prisma ./prisma
# Demo-data seed file + bundled fixtures (#249, #251). Replayed by the
# entrypoint after migrate when OCI_ENV != 'prod'. Idempotent — every
# INSERT uses ON CONFLICT DO NOTHING; upload-fixtures.mjs HEAD-checks
# before PUT. See packages/database/seed/demo.sql for the contract.
COPY packages/database/seed ./seed

# Install only the prisma CLI (no @prisma/client at runtime — we're not
# making queries, just shelling out to the migrate engine). --omit=dev
# keeps the image small.
RUN --mount=type=cache,id=npm-migrate,target=/root/.npm \
    npm install --omit=dev --no-audit --no-fund \
 && chmod +x ./entrypoint.sh \
 # npm is only needed for the install above. Drop it (+ npx) from the runtime
 # image so it doesn't ship npm's bundled tar / brace-expansion CVEs
 # (CVE-2026-59873 CRITICAL / -13149 HIGH — image scan, #374). node stays;
 # entrypoint.sh invokes prisma directly via ./node_modules/.bin/prisma.
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx

# Non-root for parity with the API container security baseline.
USER node

# entrypoint.sh composes DATABASE_URL from the per-field ECS secrets
# (DB_USERNAME, DB_PASSWORD, DB_HOST, DB_PORT, DB_NAME) wired by the
# CDK MigrateTaskDef in api-stack.ts. The password never lands in
# DATABASE_URL via the task definition itself.
ENTRYPOINT ["/app/entrypoint.sh"]
