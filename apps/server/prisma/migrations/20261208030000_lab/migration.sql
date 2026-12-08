-- Lab: the lab role, test orders and results.

ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'lab';

CREATE TABLE "LabOrder" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID,
    "testCode" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "urgent" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "chargeId" UUID,
    "collectedAt" TIMESTAMP(3),
    "collectedBy" UUID,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "createdBy" UUID NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" UUID NOT NULL,
    "deviceId" UUID,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seq" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "LabOrder_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LabResult" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "value" TEXT NOT NULL,
    "unit" TEXT,
    "flag" TEXT,
    "note" TEXT,
    "supersedesId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "createdBy" UUID NOT NULL,
    "deviceId" UUID,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seq" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "LabResult_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LabOrder_facilityId_seq_idx" ON "LabOrder"("facilityId", "seq");
CREATE INDEX "LabOrder_patientId_idx" ON "LabOrder"("patientId");
CREATE INDEX "LabResult_facilityId_seq_idx" ON "LabResult"("facilityId", "seq");
CREATE INDEX "LabResult_orderId_idx" ON "LabResult"("orderId");
CREATE INDEX "LabResult_patientId_idx" ON "LabResult"("patientId");

ALTER TABLE "LabOrder" ADD CONSTRAINT "LabOrder_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LabResult" ADD CONSTRAINT "LabResult_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Sync sequence stamp (hand-written, see the init migration)
CREATE TRIGGER "LabOrder_seq" BEFORE INSERT OR UPDATE ON "LabOrder" FOR EACH ROW EXECUTE FUNCTION "swen_stamp_seq"();
CREATE TRIGGER "LabResult_seq" BEFORE INSERT OR UPDATE ON "LabResult" FOR EACH ROW EXECUTE FUNCTION "swen_stamp_seq"();
