-- Lighter verification for buyers (FR-KYC-09). It reuses the provider KYC case and review queue; only the checklist
-- differs, and it is optional: buyers can trade without it. Administrators can change these rows later.
INSERT INTO "KycChecklistItem" ("id", "role", "country", "docType", "required", "sortOrder", "active")
VALUES
    (gen_random_uuid()::text, 'BUYER_INDIVIDUAL', '*', 'national_id', true, 1, true),
    (gen_random_uuid()::text, 'BUYER_BUSINESS', '*', 'business_registration', true, 1, true)
ON CONFLICT ("role", "country", "docType") DO NOTHING;
