-- FR-KYC-08: remember that the "expires soon" notice was sent, so the daily check sends it once per document.
ALTER TABLE "KycDocument" ADD COLUMN "expiryWarnedAt" TIMESTAMP(3);
