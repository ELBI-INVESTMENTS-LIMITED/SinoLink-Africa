-- Supplier KYC requirements.
-- Existing Agent and other role checklist records remain unchanged.

INSERT INTO "KycChecklistItem"
  ("id", "role", "country", "docType", "labelZh", "required", "sortOrder", "active")
VALUES
  (gen_random_uuid()::text, 'SUPPLIER', '*', 'BUSINESS_LICENSE',
   U&'\5546\4E1A\6267\7167', true, 1, true),

  (gen_random_uuid()::text, 'SUPPLIER', '*', 'LEGAL_REPRESENTATIVE_ID',
   U&'\6CD5\5B9A\4EE3\8868\4EBA\8EAB\4EFD\8BC1', true, 2, true),

  (gen_random_uuid()::text, 'SUPPLIER', '*', 'PREMISES_PHOTOS',
   U&'\5DE5\5382\6216\7ECF\8425\573A\6240\7167\7247', true, 3, true),

  (gen_random_uuid()::text, 'SUPPLIER', '*', 'COMPANY_BANK_ACCOUNT',
   U&'\516C\53F8\94F6\884C\8D26\6237\8BC1\660E', true, 4, true)

ON CONFLICT ("role", "country", "docType") DO NOTHING;