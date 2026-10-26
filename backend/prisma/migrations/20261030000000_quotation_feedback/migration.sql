-- A buyer's comment when they reject a quotation or ask for changes (FR-QUO-05).
CREATE TYPE "QuotationFeedbackKind" AS ENUM ('REJECTION', 'CHANGES_REQUESTED');

CREATE TABLE "QuotationFeedback" (
    "id" TEXT NOT NULL,
    "quotationId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "kind" "QuotationFeedbackKind" NOT NULL,
    "comment" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuotationFeedback_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "QuotationFeedback_quotationId_createdAt_idx" ON "QuotationFeedback"("quotationId", "createdAt");

ALTER TABLE "QuotationFeedback" ADD CONSTRAINT "QuotationFeedback_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "Quotation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
