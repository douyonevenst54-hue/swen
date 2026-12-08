-- Deaths, medico-legal cases, custody, and their append-only log.

CREATE TABLE "Death" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "admissionId" UUID,
    "visitId" UUID,
    "diedAt" TIMESTAMP(3) NOT NULL,
    "place" TEXT NOT NULL,
    "causeImmediate" TEXT NOT NULL,
    "causeImmediateCode" TEXT,
    "causeDueTo" TEXT,
    "causeUnderlying" TEXT,
    "causeUnderlyingCode" TEXT,
    "otherConditions" TEXT,
    "manner" TEXT NOT NULL,
    "note" TEXT,
    "confirmedAt" TIMESTAMP(3) NOT NULL,
    "confirmedBy" UUID NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" UUID NOT NULL,
    "deviceId" UUID,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seq" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "Death_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LegalCase" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "visitId" UUID,
    "type" TEXT NOT NULL,
    "kind" TEXT,
    "restricted" BOOLEAN NOT NULL DEFAULT true,
    "circumstances" TEXT,
    "injuries" JSONB NOT NULL DEFAULT '[]',
    "incapacityDays" INTEGER,
    "authority" TEXT,
    "reference" TEXT,
    "escortName" TEXT,
    "escortBadge" TEXT,
    "escortPhone" TEXT,
    "restrictions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "openedAt" TIMESTAMP(3) NOT NULL,
    "openedBy" UUID NOT NULL,
    "closedAt" TIMESTAMP(3),
    "closedBy" UUID,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" UUID NOT NULL,
    "deviceId" UUID,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seq" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "LegalCase_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "LegalEvent" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "item" TEXT,
    "sealNumber" TEXT,
    "personName" TEXT,
    "personRole" TEXT,
    "personId" TEXT,
    "personPhone" TEXT,
    "reference" TEXT,
    "ok" BOOLEAN,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "createdBy" UUID NOT NULL,
    "deviceId" UUID,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seq" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "LegalEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Death_facilityId_seq_idx" ON "Death"("facilityId", "seq");
CREATE INDEX "Death_facilityId_diedAt_idx" ON "Death"("facilityId", "diedAt");
CREATE INDEX "Death_patientId_idx" ON "Death"("patientId");
CREATE INDEX "LegalCase_facilityId_seq_idx" ON "LegalCase"("facilityId", "seq");
CREATE INDEX "LegalCase_patientId_idx" ON "LegalCase"("patientId");
CREATE INDEX "LegalEvent_facilityId_seq_idx" ON "LegalEvent"("facilityId", "seq");
CREATE INDEX "LegalEvent_caseId_idx" ON "LegalEvent"("caseId");
CREATE INDEX "LegalEvent_patientId_idx" ON "LegalEvent"("patientId");

ALTER TABLE "Death" ADD CONSTRAINT "Death_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LegalCase" ADD CONSTRAINT "LegalCase_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "LegalEvent" ADD CONSTRAINT "LegalEvent_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Sync sequence stamp (hand-written, see the init migration)
CREATE TRIGGER "Death_seq" BEFORE INSERT OR UPDATE ON "Death" FOR EACH ROW EXECUTE FUNCTION "swen_stamp_seq"();
CREATE TRIGGER "LegalCase_seq" BEFORE INSERT OR UPDATE ON "LegalCase" FOR EACH ROW EXECUTE FUNCTION "swen_stamp_seq"();
CREATE TRIGGER "LegalEvent_seq" BEFORE INSERT OR UPDATE ON "LegalEvent" FOR EACH ROW EXECUTE FUNCTION "swen_stamp_seq"();
