-- Sourcing agents: the product categories they source (FR-PRF-03), used to route requests (FR-REQ).
ALTER TABLE "Profile" ADD COLUMN "categoryIds" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- Messages that look like they share contact details are flagged for review, never blocked (FR-MSG-07).
ALTER TABLE "Message" ADD COLUMN "flagged" BOOLEAN NOT NULL DEFAULT false;

-- Agent verification checklist from the FRD default list (Table 10): identity document, selfie holding it, business
-- licence if trading as a firm, and proof of the payout account holder. The phone is already verified by OTP at sign-up.
-- The two rows seeded earlier are switched off, not deleted, so documents already uploaded against them stay readable.
UPDATE "KycChecklistItem" SET "active" = false WHERE "role" = 'AGENT' AND "docType" IN ('national_id', 'business_registration');
INSERT INTO "KycChecklistItem" ("id", "role", "country", "docType", "required", "sortOrder", "active")
VALUES
    (gen_random_uuid()::text, 'AGENT', '*', 'government_id', true, 1, true),
    (gen_random_uuid()::text, 'AGENT', '*', 'selfie_with_id', true, 2, true),
    (gen_random_uuid()::text, 'AGENT', '*', 'business_licence', false, 3, true),
    (gen_random_uuid()::text, 'AGENT', '*', 'payout_proof', true, 4, true)
ON CONFLICT ("role", "country", "docType") DO NOTHING;
