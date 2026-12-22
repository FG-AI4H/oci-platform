-- Each Sandbox model package issued for a model card, as issued (#586,
-- ADR-0023 D6-D8; decided on PR #919).
--
-- WHY. The package was rendered from the card on every read. Three problems:
-- the hash in the publish audit event stopped matching the served package as
-- soon as a result was linked or retracted (D7 relies on it matching); once
-- signed, every anonymous read would have been a KMS Sign call; and a
-- verifier holding a package could not fetch the same document again. A
-- package is now signed once, when it is issued, and stored.
--
-- WHAT. One row per issued package: publishing the card issues the first
-- (PUBLISHED); withdrawing it issues a signed WITHDRAWN one. The endpoint
-- serves the latest. Append only.
--
--   - `document`: the signed JSON exactly as served. TEXT, not JSONB: JSONB
--     reorders members, and the document must be returned byte for byte.
--   - `jcs_sha256`: hex SHA-256 of the RFC 8785 form without `signature`,
--     the hash the audit event holds.
--   - `kid`: the JWKS key that signed it.
--   - `issued_at`: the package's own `issuedAt`. Unique per card.
--   - ON DELETE RESTRICT: an issued package is part of the record.
--
-- ADDITIVE ONLY: a new enum and a new table. No backfill: a card published
-- before this has no package, and the endpoint says none was issued (404).
-- Placeholders signed by the platform would be false claims.

-- CreateEnum
CREATE TYPE "prediction"."ModelCardPackageStatus" AS ENUM ('PUBLISHED', 'WITHDRAWN');

-- CreateTable
CREATE TABLE "prediction"."model_card_packages" (
    "id" UUID NOT NULL,
    "model_card_id" UUID NOT NULL,
    "status" "prediction"."ModelCardPackageStatus" NOT NULL,
    "document" TEXT NOT NULL,
    "jcs_sha256" CHAR(64) NOT NULL,
    "kid" VARCHAR(128) NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "model_card_packages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "model_card_packages_model_card_id_issued_at_key" ON "prediction"."model_card_packages"("model_card_id", "issued_at");

-- AddForeignKey
ALTER TABLE "prediction"."model_card_packages" ADD CONSTRAINT "model_card_packages_model_card_id_fkey" FOREIGN KEY ("model_card_id") REFERENCES "prediction"."model_cards"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;
