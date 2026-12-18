-- Insurance: insurers, patients' coverage, the insurer's share on each charge, and claims.

ALTER TABLE "Charge" ADD COLUMN "coverageId" UUID;
ALTER TABLE "Charge" ADD COLUMN "insurerShare" INTEGER;
CREATE INDEX "Charge_coverageId_idx" ON "Charge"("coverageId");

CREATE TABLE "Insurer" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "coveragePercent" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "seq" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "Insurer_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Coverage" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "insurerId" UUID NOT NULL,
    "memberNumber" TEXT NOT NULL,
    "holderName" TEXT,
    "relation" TEXT NOT NULL DEFAULT 'self',
    "coveragePercent" INTEGER,
    "validUntil" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "createdBy" UUID NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" UUID NOT NULL,
    "deviceId" UUID,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "seq" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "Coverage_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Claim" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "insurerId" UUID NOT NULL,
    "period" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "total" INTEGER NOT NULL,
    "claimed" INTEGER NOT NULL,
    "paidAmount" INTEGER,
    "reference" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submittedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    CONSTRAINT "Claim_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ClaimLine" (
    "id" UUID NOT NULL,
    "claimId" UUID NOT NULL,
    "chargeId" UUID NOT NULL,
    "patientId" UUID NOT NULL,
    "coverageId" UUID NOT NULL,
    "memberNumber" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "insurerShare" INTEGER NOT NULL,
    "rejected" BOOLEAN NOT NULL DEFAULT false,
    "rejectReason" TEXT,
    CONSTRAINT "ClaimLine_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Insurer_facilityId_code_key" ON "Insurer"("facilityId", "code");
CREATE INDEX "Insurer_facilityId_seq_idx" ON "Insurer"("facilityId", "seq");
CREATE INDEX "Coverage_facilityId_seq_idx" ON "Coverage"("facilityId", "seq");
CREATE INDEX "Coverage_patientId_idx" ON "Coverage"("patientId");
CREATE INDEX "Coverage_insurerId_idx" ON "Coverage"("insurerId");
CREATE INDEX "Claim_facilityId_insurerId_period_idx" ON "Claim"("facilityId", "insurerId", "period");
CREATE UNIQUE INDEX "ClaimLine_chargeId_key" ON "ClaimLine"("chargeId");
CREATE INDEX "ClaimLine_claimId_idx" ON "ClaimLine"("claimId");

ALTER TABLE "Insurer" ADD CONSTRAINT "Insurer_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Coverage" ADD CONSTRAINT "Coverage_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Claim" ADD CONSTRAINT "Claim_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClaimLine" ADD CONSTRAINT "ClaimLine_claimId_fkey" FOREIGN KEY ("claimId") REFERENCES "Claim"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Sync sequence stamp (hand-written, see the init migration)
CREATE TRIGGER "Insurer_seq" BEFORE INSERT OR UPDATE ON "Insurer" FOR EACH ROW EXECUTE FUNCTION "swen_stamp_seq"();
CREATE TRIGGER "Coverage_seq" BEFORE INSERT OR UPDATE ON "Coverage" FOR EACH ROW EXECUTE FUNCTION "swen_stamp_seq"();
