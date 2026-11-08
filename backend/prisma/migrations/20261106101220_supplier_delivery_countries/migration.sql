-- AlterTable
ALTER TABLE "Profile" ADD COLUMN     "deliveryCountries" TEXT[] DEFAULT ARRAY[]::TEXT[];
