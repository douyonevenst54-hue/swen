-- Audit log of patient-data exports from the dashboard.

CREATE TABLE "ExportLog" (
    "id" UUID NOT NULL,
    "facilityId" UUID NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "kind" TEXT NOT NULL,
    "scope" TEXT,
    "rows" INTEGER,
    "ip" TEXT,
    "userAgent" TEXT,
    CONSTRAINT "ExportLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ExportLog_facilityId_at_idx" ON "ExportLog"("facilityId", "at");

ALTER TABLE "ExportLog" ADD CONSTRAINT "ExportLog_facilityId_fkey" FOREIGN KEY ("facilityId") REFERENCES "Facility"("id") ON DELETE CASCADE ON UPDATE CASCADE;
