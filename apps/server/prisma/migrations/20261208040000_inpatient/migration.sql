-- Inpatient: hospital stays (admission, discharge, referral) and the medication chart.

CREATE TABLE "Admission" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID,
    "ward" TEXT NOT NULL,
    "bed" TEXT,
    "reason" TEXT NOT NULL,
    "attendingId" UUID,
    "status" TEXT NOT NULL,
    "admittedAt" TIMESTAMP(3) NOT NULL,
    "admittedBy" UUID NOT NULL,
    "condition" TEXT,
    "dischargeDiagnosis" TEXT,
    "summary" TEXT,
    "dischargeMeds" TEXT,
    "instructions" TEXT,
    "followUpAt" TIMESTAMP(3),
    "followUpNote" TEXT,
    "followUpVisitId" UUID,
    "dischargedAt" TIMESTAMP(3),
    "dischargedBy" UUID,
    "referTo" TEXT,
    "referReason" TEXT,
    "referUrgency" TEXT,
    "counterReferral" TEXT,
    "counterReferralAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" UUID NOT NULL,
    "deviceId" UUID,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seq" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "Admission_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MedAdministration" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "prescriptionId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "scheduledFor" TIMESTAMP(3),
    "status" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "createdBy" UUID NOT NULL,
    "deviceId" UUID,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seq" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "MedAdministration_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Admission_facilityId_seq_idx" ON "Admission"("facilityId", "seq");
CREATE INDEX "Admission_facilityId_status_idx" ON "Admission"("facilityId", "status");
CREATE INDEX "Admission_patientId_idx" ON "Admission"("patientId");
CREATE INDEX "MedAdministration_facilityId_seq_idx" ON "MedAdministration"("facilityId", "seq");
CREATE INDEX "MedAdministration_prescriptionId_idx" ON "MedAdministration"("prescriptionId");
CREATE INDEX "MedAdministration_patientId_idx" ON "MedAdministration"("patientId");

ALTER TABLE "Admission" ADD CONSTRAINT "Admission_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MedAdministration" ADD CONSTRAINT "MedAdministration_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Sync sequence stamp (hand-written, see the init migration)
CREATE TRIGGER "Admission_seq" BEFORE INSERT OR UPDATE ON "Admission" FOR EACH ROW EXECUTE FUNCTION "swen_stamp_seq"();
CREATE TRIGGER "MedAdministration_seq" BEFORE INSERT OR UPDATE ON "MedAdministration" FOR EACH ROW EXECUTE FUNCTION "swen_stamp_seq"();
