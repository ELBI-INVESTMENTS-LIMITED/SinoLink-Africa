-- Exceptions raised by the nightly reconciliation and audit-chain jobs, for finance and compliance to sign off.
CREATE TABLE "OpsException" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "resolvedBy" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OpsException_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "OpsException_kind_ref_key" ON "OpsException"("kind", "ref");
CREATE INDEX "OpsException_status_createdAt_idx" ON "OpsException"("status", "createdAt");
