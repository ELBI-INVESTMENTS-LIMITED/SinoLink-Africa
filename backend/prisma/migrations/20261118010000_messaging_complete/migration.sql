-- Several attachments per message, images or PDF (FR-MSG-02). Older messages keep their single attachment in the old column.
ALTER TABLE "Message" ADD COLUMN "attachmentKeys" TEXT[] DEFAULT ARRAY[]::TEXT[];
UPDATE "Message" SET "attachmentKeys" = ARRAY["attachmentKey"] WHERE "attachmentKey" IS NOT NULL;

-- Agents and suppliers say which destination countries they ship to; none means all (FR-REQ routing).
ALTER TABLE "Profile" ADD COLUMN "destinationCountries" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- Supplier verification list from the FRD default list (Table 10): business licence with the unified social credit
-- code, legal representative's identity document, photographs of the premises and proof of the company bank account.
-- The contact person's phone is verified by OTP at sign-up. Earlier rows are switched off, not deleted.
UPDATE "KycChecklistItem" SET "active" = false WHERE "role" = 'SUPPLIER' AND "docType" IN ('director_id', 'tax_certificate');
INSERT INTO "KycChecklistItem" ("id", "role", "country", "docType", "required", "sortOrder", "active")
VALUES
    (gen_random_uuid()::text, 'SUPPLIER', '*', 'legal_representative_id', true, 2, true),
    (gen_random_uuid()::text, 'SUPPLIER', '*', 'premises_photos', true, 3, true),
    (gen_random_uuid()::text, 'SUPPLIER', '*', 'company_bank_proof', true, 4, true)
ON CONFLICT ("role", "country", "docType") DO NOTHING;
