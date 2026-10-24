-- CreateTable
CREATE TABLE "AuditInbox" (
    "seq" BIGSERIAL NOT NULL,
    "id" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditInbox_pkey" PRIMARY KEY ("seq")
);

-- CreateIndex
CREATE UNIQUE INDEX "AuditInbox_id_key" ON "AuditInbox"("id");

