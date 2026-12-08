-- Prescriptions, and the link from a dispense to the prescription it fills.

ALTER TABLE "StockMovement" ADD COLUMN "prescriptionId" UUID;

CREATE TABLE "Prescription" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID,
    "itemId" UUID,
    "drug" TEXT NOT NULL,
    "dose" TEXT NOT NULL,
    "route" TEXT NOT NULL,
    "frequency" TEXT NOT NULL,
    "durationDays" INTEGER,
    "quantity" INTEGER NOT NULL,
    "instructions" TEXT,
    "allergyOverride" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "createdBy" UUID NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" UUID NOT NULL,
    "deviceId" UUID,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seq" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "Prescription_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Prescription_facilityId_seq_idx" ON "Prescription"("facilityId", "seq");
CREATE INDEX "Prescription_patientId_idx" ON "Prescription"("patientId");

ALTER TABLE "Prescription" ADD CONSTRAINT "Prescription_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Sync sequence stamp (hand-written, see the init migration)
CREATE TRIGGER "Prescription_seq" BEFORE INSERT OR UPDATE ON "Prescription" FOR EACH ROW EXECUTE FUNCTION "swen_stamp_seq"();
