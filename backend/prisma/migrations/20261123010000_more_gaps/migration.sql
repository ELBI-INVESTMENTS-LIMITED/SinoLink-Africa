-- FR-PAY-02: how the buyer chose to pay (never the phone number)
ALTER TABLE "Payment" ADD COLUMN "method" TEXT;
-- FR-PRF-04: supplier business licence reference, private
ALTER TABLE "Profile" ADD COLUMN "licenceRef" TEXT;
