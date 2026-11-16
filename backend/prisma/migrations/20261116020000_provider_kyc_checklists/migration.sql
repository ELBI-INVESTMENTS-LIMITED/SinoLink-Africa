-- Verification checklists for providers (FR-KYC-01). Production only had the buyer rows, so a logistics partner,
-- supplier or agent opened Verification and found nothing to upload. Administrators can change these later in
-- Master data; existing rows are left alone.
INSERT INTO "KycChecklistItem" ("id", "role", "country", "docType", "required", "sortOrder", "active")
VALUES
    (gen_random_uuid()::text, 'LOGISTICS', '*', 'business_registration', true, 1, true),
    (gen_random_uuid()::text, 'LOGISTICS', '*', 'transport_licence', true, 2, true),
    (gen_random_uuid()::text, 'LOGISTICS', '*', 'director_id', true, 3, true),
    (gen_random_uuid()::text, 'LOGISTICS', '*', 'insurance_certificate', false, 4, true),
    (gen_random_uuid()::text, 'SUPPLIER', '*', 'business_licence', true, 1, true),
    (gen_random_uuid()::text, 'SUPPLIER', '*', 'director_id', true, 2, true),
    (gen_random_uuid()::text, 'SUPPLIER', '*', 'tax_certificate', false, 3, true),
    (gen_random_uuid()::text, 'AGENT', '*', 'national_id', true, 1, true),
    (gen_random_uuid()::text, 'AGENT', '*', 'business_registration', false, 2, true)
ON CONFLICT ("role", "country", "docType") DO NOTHING;
