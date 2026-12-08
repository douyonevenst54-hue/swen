-- Disease surveillance: the focal point role and surveillance case events.

ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'focal';

CREATE TABLE "SurveillanceEvent" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID,
    "kind" TEXT NOT NULL,
    "trigger" TEXT,
    "label" TEXT,
    "diagnosisId" UUID,
    "outcome" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "createdBy" UUID NOT NULL,
    "deviceId" UUID,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seq" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "SurveillanceEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SurveillanceEvent_facilityId_seq_idx" ON "SurveillanceEvent"("facilityId", "seq");
CREATE INDEX "SurveillanceEvent_facilityId_caseId_idx" ON "SurveillanceEvent"("facilityId", "caseId");
CREATE INDEX "SurveillanceEvent_patientId_idx" ON "SurveillanceEvent"("patientId");

ALTER TABLE "SurveillanceEvent" ADD CONSTRAINT "SurveillanceEvent_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Sync sequence stamp (hand-written, see the init migration)
CREATE TRIGGER "SurveillanceEvent_seq" BEFORE INSERT OR UPDATE ON "SurveillanceEvent" FOR EACH ROW EXECUTE FUNCTION "swen_stamp_seq"();
