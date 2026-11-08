ALTER TABLE "KycCase" ADD COLUMN "payoutAccountHolderName" TEXT;
ALTER TABLE "KycChecklistItem" ADD COLUMN "labelZh" TEXT;

CREATE TABLE "ProviderCategory" (
    "providerId" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    CONSTRAINT "ProviderCategory_pkey" PRIMARY KEY ("providerId", "categoryId")
);

ALTER TABLE "ProviderCategory" ADD CONSTRAINT "ProviderCategory_providerId_fkey"
  FOREIGN KEY ("providerId") REFERENCES "Profile"("userId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ProviderCategory" ADD CONSTRAINT "ProviderCategory_categoryId_fkey"
  FOREIGN KEY ("categoryId") REFERENCES "Category"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "ProviderCategory_categoryId_idx" ON "ProviderCategory"("categoryId");

ALTER TABLE "QuotationVersion" ADD COLUMN "sourcingFeeMinor" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "QuotationVersion" ADD COLUMN "sourcingFeeBps" INTEGER;
ALTER TABLE "QuotationVersion" ADD COLUMN "inspectionFeeMinor" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "QuotationVersion" ADD COLUMN "handlingMinor" BIGINT NOT NULL DEFAULT 0;
ALTER TABLE "QuotationVersion" ADD COLUMN "otherLines" JSONB;

INSERT INTO "KycChecklistItem" ("id", "role", "country", "docType", "labelZh", "required", "sortOrder")
VALUES
  ('cn-agent-id', 'AGENT', 'CN', 'GOVERNMENT_ID', '政府签发的身份证件', true, 10),
  ('cn-agent-selfie', 'AGENT', 'CN', 'SELFIE_WITH_ID', '手持证件自拍照', true, 20),
  ('cn-agent-phone', 'AGENT', 'CN', 'PHONE_VERIFICATION', '手机号验证', true, 30),
  ('cn-agent-business', 'AGENT', 'CN', 'BUSINESS_LICENSE', '营业执照（如适用）', false, 40),
  ('cn-agent-payout', 'AGENT', 'CN', 'PAYOUT_ACCOUNT_HOLDER', '收款账户持有人证明', true, 50)
ON CONFLICT ("role", "country", "docType") DO NOTHING;
