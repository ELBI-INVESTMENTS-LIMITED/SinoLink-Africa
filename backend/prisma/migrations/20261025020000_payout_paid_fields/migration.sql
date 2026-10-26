-- AlterTable
ALTER TABLE "Payout" ADD COLUMN     "paidAt" TIMESTAMP(3),
ADD COLUMN     "paidBy" TEXT,
ADD COLUMN     "reference" TEXT;

