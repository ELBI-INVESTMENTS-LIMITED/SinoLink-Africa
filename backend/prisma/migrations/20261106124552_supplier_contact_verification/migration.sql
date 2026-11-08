-- AlterTable
ALTER TABLE "OtpCode" ADD COLUMN     "destinationHash" TEXT;

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "emailVerifiedAt" TIMESTAMP(3),
ADD COLUMN     "phoneVerifiedAt" TIMESTAMP(3);
