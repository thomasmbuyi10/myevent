ALTER TYPE "PaymentProvider" ADD VALUE 'GENIUSPAY';

ALTER TABLE "User" ADD COLUMN "email" TEXT;
ALTER TABLE "User" ALTER COLUMN "phone" DROP NOT NULL;
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

ALTER TABLE "OtpChallenge" RENAME COLUMN "phone" TO "email";
DELETE FROM "OtpChallenge";
CREATE INDEX "OtpChallenge_email_createdAt_idx" ON "OtpChallenge"("email", "createdAt");
DROP INDEX "OtpChallenge_phone_createdAt_idx";

ALTER TABLE "Payment" ADD COLUMN "payerPhone" TEXT;
ALTER TABLE "Payment" ADD COLUMN "providerCheckoutUrl" TEXT;

ALTER TABLE "Stand" ADD COLUMN "slug" TEXT;
ALTER TABLE "Stand" ADD COLUMN "managerTokenHash" TEXT;
ALTER TABLE "Stand" ADD COLUMN "description" TEXT;
ALTER TABLE "Stand" ADD COLUMN "menuImageUrl" TEXT;
UPDATE "Stand" SET "slug" = 'stand-' || "id", "managerTokenHash" = md5(random()::text || clock_timestamp()::text || "id");
ALTER TABLE "Stand" ALTER COLUMN "slug" SET NOT NULL;
ALTER TABLE "Stand" ALTER COLUMN "managerTokenHash" SET NOT NULL;
CREATE UNIQUE INDEX "Stand_slug_key" ON "Stand"("slug");
CREATE UNIQUE INDEX "Stand_managerTokenHash_key" ON "Stand"("managerTokenHash");

CREATE TABLE "StandItem" (
    "id" TEXT NOT NULL,
    "standId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "priceFc" INTEGER NOT NULL,
    "imageUrl" TEXT,
    "isAvailable" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StandItem_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "StandItem_standId_isAvailable_idx" ON "StandItem"("standId", "isAvailable");
ALTER TABLE "StandItem" ADD CONSTRAINT "StandItem_standId_fkey" FOREIGN KEY ("standId") REFERENCES "Stand"("id") ON DELETE CASCADE ON UPDATE CASCADE;
