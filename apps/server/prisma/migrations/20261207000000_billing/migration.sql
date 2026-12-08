-- Billing basics: price list, charges, payments, cash closings. Amounts in centimes.

-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'cashier';

-- AlterTable
ALTER TABLE "Item" ADD COLUMN "price" INTEGER;

-- CreateTable
CREATE TABLE "ServicePrice" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "seq" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "ServicePrice_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Charge" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID,
    "priceId" UUID,
    "itemId" UUID,
    "code" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitPrice" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "voidsId" UUID,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "createdBy" UUID NOT NULL,
    "deviceId" UUID,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seq" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "Charge_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Payment" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID,
    "amount" INTEGER NOT NULL,
    "method" TEXT NOT NULL,
    "reference" TEXT,
    "receiptNo" TEXT NOT NULL,
    "voidsId" UUID,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "createdBy" UUID NOT NULL,
    "deviceId" UUID,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seq" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CashClosing" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "from" TIMESTAMP(3) NOT NULL,
    "to" TIMESTAMP(3) NOT NULL,
    "expected" JSONB NOT NULL,
    "countedCash" INTEGER NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "createdBy" UUID NOT NULL,
    "deviceId" UUID,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seq" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "CashClosing_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ServicePrice_facilityId_code_key" ON "ServicePrice"("facilityId", "code");
CREATE INDEX "ServicePrice_facilityId_seq_idx" ON "ServicePrice"("facilityId", "seq");
CREATE INDEX "Charge_facilityId_seq_idx" ON "Charge"("facilityId", "seq");
CREATE INDEX "Charge_patientId_idx" ON "Charge"("patientId");
CREATE INDEX "Charge_facilityId_createdAt_idx" ON "Charge"("facilityId", "createdAt");
CREATE INDEX "Payment_facilityId_seq_idx" ON "Payment"("facilityId", "seq");
CREATE INDEX "Payment_patientId_idx" ON "Payment"("patientId");
CREATE INDEX "Payment_facilityId_createdAt_idx" ON "Payment"("facilityId", "createdAt");
CREATE INDEX "CashClosing_facilityId_seq_idx" ON "CashClosing"("facilityId", "seq");
CREATE INDEX "CashClosing_facilityId_createdAt_idx" ON "CashClosing"("facilityId", "createdAt");

-- AddForeignKey
ALTER TABLE "ServicePrice" ADD CONSTRAINT "ServicePrice_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Charge" ADD CONSTRAINT "Charge_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CashClosing" ADD CONSTRAINT "CashClosing_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Sync sequence stamps (hand-written, see the init migration)
CREATE TRIGGER "ServicePrice_seq" BEFORE INSERT OR UPDATE ON "ServicePrice" FOR EACH ROW EXECUTE FUNCTION "swen_stamp_seq"();
CREATE TRIGGER "Charge_seq" BEFORE INSERT OR UPDATE ON "Charge" FOR EACH ROW EXECUTE FUNCTION "swen_stamp_seq"();
CREATE TRIGGER "Payment_seq" BEFORE INSERT OR UPDATE ON "Payment" FOR EACH ROW EXECUTE FUNCTION "swen_stamp_seq"();
CREATE TRIGGER "CashClosing_seq" BEFORE INSERT OR UPDATE ON "CashClosing" FOR EACH ROW EXECUTE FUNCTION "swen_stamp_seq"();
