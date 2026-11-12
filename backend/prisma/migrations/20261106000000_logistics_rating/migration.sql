-- Rating the logistics partner (FR-LOG-07). A buyer now has up to two reviews per order: one for the provider and one
-- for the carrier. Existing rows are all provider reviews.
ALTER TABLE "Review" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'PARTY';
DROP INDEX "Review_orderId_reviewerId_key";
CREATE UNIQUE INDEX "Review_orderId_reviewerId_kind_key" ON "Review"("orderId", "reviewerId", "kind");
