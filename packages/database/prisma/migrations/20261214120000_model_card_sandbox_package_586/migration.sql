-- The model card fields the AI for Good Sandbox model package needs (#586,
-- ADR-0023 D1).
--
-- WHY. The platform renders a signed Sandbox model package from each
-- published model card. The card had no artefact reference, licence, image
-- digest, I/O contract, runtime or SBOM, so the package had nothing to say in
-- its model, runtime, interfaces and rights sections.
--
-- ADDITIVE ONLY: seven nullable columns on `prediction.model_cards`. No
-- constraint, no index, no existing column altered.
--
--   1. `artefact_ref`, `image_digest`, `licence`, `io_schema`, `runtime`,
--      `sbom_ref`: declared by the provider, validated by the shared Zod
--      schemas at the API boundary.
--
--   2. `published_at`: when the card moved to PUBLISHED. The package states
--      it as `issuedAt`, and the publish audit event holds the package hash
--      (ADR-0023 D7); a timestamp that changed with every read would make
--      that hash impossible to reproduce.
--
-- BACKFILL of `published_at`, for cards already PUBLISHED or WITHDRAWN (a
-- card is withdrawn only from PUBLISHED): the time of the last
-- `modelcard.status.changed` audit event to PUBLISHED; for a card with no
-- such event (rows written by the seed, which bypasses the API), its
-- `updated_at`, the best time on record. DRAFT and SUBMITTED cards stay NULL.

-- AlterTable
ALTER TABLE "prediction"."model_cards"
    ADD COLUMN "artefact_ref" TEXT,
    ADD COLUMN "image_digest" TEXT,
    ADD COLUMN "licence" VARCHAR(100),
    ADD COLUMN "io_schema" JSONB,
    ADD COLUMN "runtime" JSONB,
    ADD COLUMN "sbom_ref" TEXT,
    ADD COLUMN "published_at" TIMESTAMP(3);

-- Backfill
UPDATE "prediction"."model_cards" mc
SET "published_at" = COALESCE(
    (SELECT max(e."occurred_at")
       FROM "platform"."audit_events" e
      WHERE e."module" = 'prediction'
        AND e."action" = 'modelcard.status.changed'
        AND e."subject_type" = 'model-card'
        AND e."subject_id" = mc."id"::text
        AND e."payload"->>'to' = 'PUBLISHED'),
    mc."updated_at")
WHERE mc."status" IN ('PUBLISHED', 'WITHDRAWN');
