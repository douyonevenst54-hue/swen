"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { DASHBOARD_ACTOR_ID, SurveillanceOutcome } from "@swen/core";
import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { currentFacility } from "@/lib/facility";
import { withFacilityLock } from "@/lib/sync";

/** The director records, from the dashboard, that MSPP was informed or that a case is closed. */
export async function recordCaseStep(form: FormData): Promise<void> {
  await requireAdmin();
  const { facility } = await currentFacility();
  if (!facility) return;
  const caseId = String(form.get("caseId") ?? "");
  const kind = String(form.get("kind") ?? "");
  const note = String(form.get("note") ?? "").trim().slice(0, 500) || null;
  const outcome = SurveillanceOutcome.safeParse(form.get("outcome"));
  if (!/^[0-9a-f-]{36}$/i.test(caseId) || (kind !== "mspp_notified" && kind !== "closed")) return;
  if (kind === "mspp_notified" && !note) return; // how and whom must be written down
  await withFacilityLock(db(), facility.id, async (tx) => {
    const open = await tx.surveillanceEvent.findFirst({ where: { facilityId: facility.id, caseId, kind: "opened" }, select: { patientId: true, visitId: true } });
    if (!open) return;
    await tx.surveillanceEvent.create({
      data: {
        id: randomUUID(), facilityId: facility.id, caseId, patientId: open.patientId, visitId: open.visitId, kind,
        outcome: kind === "closed" ? (outcome.success ? outcome.data : "other") : null, note, createdAt: new Date(), createdBy: DASHBOARD_ACTOR_ID,
      },
    });
  });
  revalidatePath("/surveillance");
}
