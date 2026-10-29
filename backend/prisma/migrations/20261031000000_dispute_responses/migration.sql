-- A dispute now has a category, and both parties can respond with text and photo evidence (FR-DSP-01).
ALTER TABLE "Dispute" ADD COLUMN "category" TEXT NOT NULL DEFAULT 'OTHER';

CREATE TABLE "DisputeResponse" (
    "id" TEXT NOT NULL,
    "disputeId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "storageKeys" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DisputeResponse_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DisputeResponse_disputeId_createdAt_idx" ON "DisputeResponse"("disputeId", "createdAt");

ALTER TABLE "DisputeResponse" ADD CONSTRAINT "DisputeResponse_disputeId_fkey" FOREIGN KEY ("disputeId") REFERENCES "Dispute"("id") ON DELETE CASCADE ON UPDATE CASCADE;
