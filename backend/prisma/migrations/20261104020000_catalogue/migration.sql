-- Supplier catalogue (FR-CAT-01..05). Optional: the endpoints answer only while the catalogue flag is on.
CREATE TYPE "ListingStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'PUBLISHED', 'HIDDEN', 'REJECTED');

CREATE TABLE "Listing" (
    "id" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "categoryId" TEXT,
    "specifications" JSONB,
    "priceTiers" JSONB,
    "currency" TEXT NOT NULL,
    "minOrderQty" INTEGER NOT NULL,
    "availability" TEXT NOT NULL,
    "status" "ListingStatus" NOT NULL DEFAULT 'DRAFT',
    "decisionReason" TEXT,
    "decidedBy" TEXT,
    "decidedAt" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Listing_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ListingImage" (
    "id" TEXT NOT NULL,
    "listingId" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ListingImage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Listing_supplierId_idx" ON "Listing"("supplierId");
CREATE INDEX "Listing_status_categoryId_idx" ON "Listing"("status", "categoryId");
CREATE INDEX "ListingImage_listingId_idx" ON "ListingImage"("listingId");
ALTER TABLE "ListingImage" ADD CONSTRAINT "ListingImage_listingId_fkey" FOREIGN KEY ("listingId") REFERENCES "Listing"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A request started from a listing remembers it (FR-CAT-04).
ALTER TABLE "SourcingRequest" ADD COLUMN "listingId" TEXT;

-- Search (FR-CAT-03): full-text for words, trigrams for typos and partial words. Only published rows are indexed.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX "Listing_search_fts_idx" ON "Listing" USING GIN (to_tsvector('simple', "title" || ' ' || "description")) WHERE "status" = 'PUBLISHED';
CREATE INDEX "Listing_title_trgm_idx" ON "Listing" USING GIN ("title" gin_trgm_ops) WHERE "status" = 'PUBLISHED';
