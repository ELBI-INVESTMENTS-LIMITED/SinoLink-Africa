-- FR-ADM-10: governed AI suggestions for administrators
CREATE TABLE "AiSuggestion" (
  "id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "entityType" TEXT NOT NULL,
  "entityId" TEXT NOT NULL,
  "facts" JSONB NOT NULL,
  "output" TEXT NOT NULL,
  "advisor" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "requestedBy" TEXT NOT NULL,
  "decidedBy" TEXT,
  "decisionNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decidedAt" TIMESTAMP(3),
  CONSTRAINT "AiSuggestion_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "AiSuggestion_entityType_entityId_createdAt_idx" ON "AiSuggestion"("entityType", "entityId", "createdAt");

-- FR-ORD-11: orders shipped together
ALTER TABLE "Order" ADD COLUMN "groupId" TEXT;
CREATE INDEX "Order_groupId_idx" ON "Order"("groupId");
