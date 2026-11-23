-- FR-QUO-10: photos and proforma invoices on a quotation version
ALTER TABLE "QuotationVersion" ADD COLUMN "attachmentKeys" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
-- FR-REV-06: the reviewed person's one public reply
ALTER TABLE "Review" ADD COLUMN "reply" TEXT, ADD COLUMN "repliedAt" TIMESTAMP(3);
-- FR-MSG-04: when the other side's app received a message
ALTER TABLE "Message" ADD COLUMN "deliveredAt" TIMESTAMP(3);
