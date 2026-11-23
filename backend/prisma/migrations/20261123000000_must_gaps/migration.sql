-- FR-ORD-01: human-readable order reference SLA-YYYYMM-NNNNNN
CREATE SEQUENCE IF NOT EXISTS "order_ref_seq" START 1;
ALTER TABLE "Order" ADD COLUMN "reference" TEXT;
UPDATE "Order" o SET "reference" = 'SLA-' || to_char(r."createdAt", 'YYYYMM') || '-' || lpad(r.n::text, 6, '0')
FROM (SELECT id, "createdAt", nextval('order_ref_seq') AS n FROM (SELECT id, "createdAt" FROM "Order" ORDER BY "createdAt") s) r
WHERE o.id = r.id;
CREATE UNIQUE INDEX "Order_reference_key" ON "Order"("reference");

-- FR-REV-04: admin can hide a review, with a reason
ALTER TABLE "Review" ADD COLUMN "hiddenAt" TIMESTAMP(3), ADD COLUMN "hiddenReason" TEXT, ADD COLUMN "hiddenBy" TEXT;

-- FR-DSP-02: more dispute statuses
ALTER TYPE "DisputeStatus" ADD VALUE IF NOT EXISTS 'UNDER_REVIEW';
ALTER TYPE "DisputeStatus" ADD VALUE IF NOT EXISTS 'AWAITING_INFO';
ALTER TYPE "DisputeStatus" ADD VALUE IF NOT EXISTS 'CLOSED';

-- FR-DSP-04 split, FR-DSP-06 targets
ALTER TABLE "Dispute" ADD COLUMN "buyerBps" INTEGER, ADD COLUMN "firstResponseAt" TIMESTAMP(3), ADD COLUMN "infoRequest" TEXT;
ALTER TABLE "ReleaseRequest" ADD COLUMN "buyerBps" INTEGER;
