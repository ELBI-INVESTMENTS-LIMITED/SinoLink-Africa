-- Logistics partners: the lanes they serve (FR-PRF-05), and shipment requests with partner quotes and assignment (FR-LOG-04).
ALTER TABLE "Profile" ADD COLUMN "serviceLanes" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "transportModes" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN "contactPerson" TEXT,
ADD COLUMN "transitTimes" TEXT;

CREATE TABLE "ShipmentRequest" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "originCountry" TEXT NOT NULL,
    "destinationCountry" TEXT NOT NULL,
    "mode" TEXT,
    "packages" INTEGER,
    "weightKg" DECIMAL(10,2),
    "volumeCbm" DECIMAL(10,3),
    "readyDate" TIMESTAMP(3),
    "notes" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "assignedPartnerId" TEXT,
    "assignedQuoteId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShipmentRequest_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ShipmentQuote" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "amountMinor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL,
    "transitDays" INTEGER NOT NULL,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ShipmentQuote_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ShipmentRequest_orderId_idx" ON "ShipmentRequest"("orderId");
CREATE INDEX "ShipmentRequest_status_originCountry_destinationCountry_idx" ON "ShipmentRequest"("status", "originCountry", "destinationCountry");
CREATE INDEX "ShipmentRequest_assignedPartnerId_idx" ON "ShipmentRequest"("assignedPartnerId");
CREATE UNIQUE INDEX "ShipmentQuote_requestId_partnerId_key" ON "ShipmentQuote"("requestId", "partnerId");
CREATE INDEX "ShipmentQuote_partnerId_idx" ON "ShipmentQuote"("partnerId");

ALTER TABLE "ShipmentQuote" ADD CONSTRAINT "ShipmentQuote_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "ShipmentRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
