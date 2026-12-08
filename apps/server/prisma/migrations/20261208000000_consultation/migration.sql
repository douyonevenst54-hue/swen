-- Consultation: clinical notes, diagnoses (ICD-10), allergies. Append-only.

CREATE TABLE "ClinicalNote" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID,
    "kind" TEXT NOT NULL,
    "history" TEXT,
    "exam" TEXT,
    "assessment" TEXT,
    "plan" TEXT,
    "supersedesId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "createdBy" UUID NOT NULL,
    "deviceId" UUID,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seq" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "ClinicalNote_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Diagnosis" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID,
    "code" TEXT,
    "label" TEXT NOT NULL,
    "primary" BOOLEAN NOT NULL DEFAULT false,
    "certainty" TEXT NOT NULL,
    "chronic" BOOLEAN NOT NULL DEFAULT false,
    "removed" BOOLEAN NOT NULL DEFAULT false,
    "supersedesId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "createdBy" UUID NOT NULL,
    "deviceId" UUID,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seq" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "Diagnosis_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Allergy" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "substance" TEXT NOT NULL,
    "reaction" TEXT,
    "severity" TEXT NOT NULL,
    "removed" BOOLEAN NOT NULL DEFAULT false,
    "supersedesId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "createdBy" UUID NOT NULL,
    "deviceId" UUID,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seq" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "Allergy_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ClinicalNote_facilityId_seq_idx" ON "ClinicalNote"("facilityId", "seq");
CREATE INDEX "ClinicalNote_patientId_idx" ON "ClinicalNote"("patientId");
CREATE INDEX "Diagnosis_facilityId_seq_idx" ON "Diagnosis"("facilityId", "seq");
CREATE INDEX "Diagnosis_patientId_idx" ON "Diagnosis"("patientId");
CREATE INDEX "Diagnosis_facilityId_code_createdAt_idx" ON "Diagnosis"("facilityId", "code", "createdAt");
CREATE INDEX "Allergy_facilityId_seq_idx" ON "Allergy"("facilityId", "seq");
CREATE INDEX "Allergy_patientId_idx" ON "Allergy"("patientId");

ALTER TABLE "ClinicalNote" ADD CONSTRAINT "ClinicalNote_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Diagnosis" ADD CONSTRAINT "Diagnosis_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Allergy" ADD CONSTRAINT "Allergy_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Sync sequence stamps (hand-written, see the init migration)
CREATE TRIGGER "ClinicalNote_seq" BEFORE INSERT OR UPDATE ON "ClinicalNote" FOR EACH ROW EXECUTE FUNCTION "swen_stamp_seq"();
CREATE TRIGGER "Diagnosis_seq" BEFORE INSERT OR UPDATE ON "Diagnosis" FOR EACH ROW EXECUTE FUNCTION "swen_stamp_seq"();
CREATE TRIGGER "Allergy_seq" BEFORE INSERT OR UPDATE ON "Allergy" FOR EACH ROW EXECUTE FUNCTION "swen_stamp_seq"();
