-- SRS 8.5: remember that the 24-hour reminder and the expiry notice were sent, so each goes out once per version.
ALTER TABLE "QuotationVersion" ADD COLUMN "expiryWarnedAt" TIMESTAMP(3);
ALTER TABLE "QuotationVersion" ADD COLUMN "expiredNotifiedAt" TIMESTAMP(3);
