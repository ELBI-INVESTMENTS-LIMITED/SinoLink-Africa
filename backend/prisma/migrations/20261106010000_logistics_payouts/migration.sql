-- Logistics partner earnings (FR-LOG): freight is carved out of the provider's escrow share and paid to the partner.
ALTER TABLE "Order" ADD COLUMN "freightMinor" BIGINT NOT NULL DEFAULT 0,
                    ADD COLUMN "freightSettledMinor" BIGINT NOT NULL DEFAULT 0,
                    ADD COLUMN "freightPartnerId" TEXT;
ALTER TABLE "Payout" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'PROVIDER';
CREATE INDEX "Payout_kind_status_idx" ON "Payout"("kind", "status");
