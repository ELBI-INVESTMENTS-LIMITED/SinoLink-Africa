-- The currency a person prefers to work in (FR-PRF-09); new requests start with it.
ALTER TABLE "Profile" ADD COLUMN "preferredCurrency" TEXT;
