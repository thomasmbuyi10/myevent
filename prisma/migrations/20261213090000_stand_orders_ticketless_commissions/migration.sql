ALTER TABLE "Event" ADD COLUMN "ticketRequired" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "Stand" ADD COLUMN "managerEmail" TEXT;

CREATE TYPE "StandOrderStatus" AS ENUM ('AWAITING_VENDOR', 'CONFIRMED', 'CANCELLED');

CREATE TABLE "CommissionRule" (
    "transactionKind" "TransactionKind" NOT NULL,
    "rateBps" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CommissionRule_pkey" PRIMARY KEY ("transactionKind")
);

CREATE TABLE "CommissionEntry" (
    "id" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "transactionKind" "TransactionKind" NOT NULL,
    "grossFc" INTEGER NOT NULL,
    "amountFc" INTEGER NOT NULL,
    "rateBps" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CommissionEntry_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "StandOrder" (
    "id" TEXT NOT NULL,
    "standId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "status" "StandOrderStatus" NOT NULL DEFAULT 'AWAITING_VENDOR',
    "amountFc" INTEGER NOT NULL,
    "commissionFc" INTEGER NOT NULL DEFAULT 0,
    "commissionRateBps" INTEGER NOT NULL DEFAULT 0,
    "vendorAmountFc" INTEGER NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "managerId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    CONSTRAINT "StandOrder_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "StandOrderItem" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "standItemId" TEXT,
    "name" TEXT NOT NULL,
    "unitPriceFc" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    CONSTRAINT "StandOrderItem_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CommissionEntry_sourceId_key" ON "CommissionEntry"("sourceId");
CREATE INDEX "CommissionEntry_transactionKind_createdAt_idx" ON "CommissionEntry"("transactionKind", "createdAt");
CREATE UNIQUE INDEX "StandOrder_paymentId_key" ON "StandOrder"("paymentId");
CREATE UNIQUE INDEX "StandOrder_idempotencyKey_key" ON "StandOrder"("idempotencyKey");
CREATE INDEX "StandOrder_standId_status_createdAt_idx" ON "StandOrder"("standId", "status", "createdAt");
CREATE INDEX "StandOrder_customerId_createdAt_idx" ON "StandOrder"("customerId", "createdAt");
CREATE INDEX "StandOrderItem_orderId_idx" ON "StandOrderItem"("orderId");

ALTER TABLE "StandOrder" ADD CONSTRAINT "StandOrder_standId_fkey"
FOREIGN KEY ("standId") REFERENCES "Stand"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StandOrder" ADD CONSTRAINT "StandOrder_customerId_fkey"
FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StandOrder" ADD CONSTRAINT "StandOrder_managerId_fkey"
FOREIGN KEY ("managerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "StandOrder" ADD CONSTRAINT "StandOrder_paymentId_fkey"
FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StandOrderItem" ADD CONSTRAINT "StandOrderItem_orderId_fkey"
FOREIGN KEY ("orderId") REFERENCES "StandOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StandOrderItem" ADD CONSTRAINT "StandOrderItem_standItemId_fkey"
FOREIGN KEY ("standItemId") REFERENCES "StandItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;
