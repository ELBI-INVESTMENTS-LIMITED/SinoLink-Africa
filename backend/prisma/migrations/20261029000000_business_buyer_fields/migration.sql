-- Business buyers: tax identification number on the profile and the bulk fields on a sourcing request (FR-PRF-02, FR-REQ-04, FR-REQ-05).
ALTER TABLE "Profile" ADD COLUMN "taxId" TEXT;

ALTER TABLE "SourcingRequest"
  ADD COLUMN "destinationCity" TEXT,
  ADD COLUMN "requiredBy" DATE,
  ADD COLUMN "qualityRequirements" TEXT,
  ADD COLUMN "targetUnitPriceMinor" BIGINT,
  ADD COLUMN "packagingRequirements" TEXT,
  ADD COLUMN "tradeTerms" TEXT;
