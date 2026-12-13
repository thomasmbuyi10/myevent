CREATE TYPE "TicketCategory" AS ENUM ('STANDARD', 'VIP', 'VVIP');

ALTER TABLE "TicketType"
ADD COLUMN "category" "TicketCategory" NOT NULL DEFAULT 'STANDARD';

INSERT INTO "CommissionRule" ("transactionKind", "rateBps", "isActive", "updatedAt")
VALUES
  ('TOP_UP', 250, true, CURRENT_TIMESTAMP),
  ('TICKET_PURCHASE', 250, true, CURRENT_TIMESTAMP),
  ('SERVICE_PURCHASE', 250, true, CURRENT_TIMESTAMP),
  ('STAND_PAYMENT', 250, true, CURRENT_TIMESTAMP),
  ('REFUND', 250, true, CURRENT_TIMESTAMP)
ON CONFLICT ("transactionKind") DO UPDATE
SET "rateBps" = EXCLUDED."rateBps",
    "isActive" = EXCLUDED."isActive",
    "updatedAt" = CURRENT_TIMESTAMP;
