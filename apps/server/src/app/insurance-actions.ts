"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { parseHtg } from "@swen/core";
import type { FormState } from "@/app/actions";
import { requireAdmin } from "@/lib/admin";
import { unclaimedLines } from "@/lib/claims";
import { db } from "@/lib/db";
import { currentFacility } from "@/lib/facility";
import { getI18n } from "@/lib/locale";
import { withFacilityLock } from "@/lib/sync";

const ok = (message?: string): FormState => ({ ok: true, message, at: Date.now() });
const fail = (message: string): FormState => ({ ok: false, message, at: Date.now() });

async function facilityOrThrow() {
  await requireAdmin();
  const { facility } = await currentFacility();
  if (!facility) throw new Error("No facility");
  return facility;
}

const InsurerForm = z.object({
  code: z.string().trim().min(1).max(30).transform((s) => s.toUpperCase().replace(/\s+/g, "-")),
  name: z.string().trim().min(1).max(120),
  coveragePercent: z.coerce.number().int().min(0).max(100),
});

export async function createInsurer(_: FormState, form: FormData): Promise<FormState> {
  const facility = await facilityOrThrow();
  const { t } = await getI18n();
  const parsed = InsurerForm.safeParse(Object.fromEntries(form));
  if (!parsed.success) return fail(t("dash.invalid", { problems: parsed.error.issues.map((i) => i.path.join(".")).join(", ") }));
  if (await db().insurer.findFirst({ where: { facilityId: facility.id, code: parsed.data.code }, select: { id: true } })) return fail(t("dash.invalid", { problems: `${t("dash.ins.code")} ${parsed.data.code}` }));
  await withFacilityLock(db(), facility.id, (tx) => tx.insurer.create({ data: { id: randomUUID(), facilityId: facility.id, ...parsed.data, updatedAt: new Date() } }));
  revalidatePath("/insurance");
  return ok(`${t("dash.saved")} ${parsed.data.code}`);
}

export async function updateInsurer(form: FormData): Promise<void> {
  const facility = await facilityOrThrow();
  const id = String(form.get("insurerId") ?? "");
  const pct = z.coerce.number().int().min(0).max(100).safeParse(form.get("coveragePercent"));
  const active = form.get("active");
  if (!id) return;
  await withFacilityLock(db(), facility.id, (tx) =>
    tx.insurer.update({ where: { id, facilityId: facility.id }, data: { ...(pct.success ? { coveragePercent: pct.data } : {}), ...(active != null ? { active: active === "1" } : {}), updatedAt: new Date() } }),
  );
  revalidatePath("/insurance");
}

/** Freezes the month's unclaimed lines of one insurer into a claim. */
export async function prepareClaim(form: FormData): Promise<void> {
  const facility = await facilityOrThrow();
  const insurerId = String(form.get("insurerId") ?? "");
  const month = String(form.get("month") ?? "");
  const insurer = await db().insurer.findFirst({ where: { id: insurerId, facilityId: facility.id } });
  if (!insurer) return;
  const id = randomUUID();
  const made = await withFacilityLock(db(), facility.id, async (tx) => {
    const found = await unclaimedLines(tx, facility.id, insurerId, month);
    if (!found || !found.lines.length) return false;
    await tx.claim.create({
      data: {
        id, facilityId: facility.id, insurerId, period: month, total: found.lines.reduce((s, l) => s + l.amount, 0), claimed: found.lines.reduce((s, l) => s + l.insurerShare, 0),
        lines: {
          create: found.lines.map((l) => ({
            id: randomUUID(), chargeId: l.chargeId, patientId: l.patientId, coverageId: l.coverageId, memberNumber: found.members.get(l.coverageId) ?? "",
            date: new Date(l.date), code: l.code, description: l.description, quantity: l.quantity, amount: l.amount, insurerShare: l.insurerShare,
          })),
        },
      },
    });
    return true;
  });
  revalidatePath("/insurance");
  if (made) redirect(`/insurance/claims/${id}`);
}

async function recount(claimId: string) {
  const lines = await db().claimLine.findMany({ where: { claimId }, select: { insurerShare: true, rejected: true } });
  await db().claim.update({ where: { id: claimId }, data: { claimed: lines.filter((l) => !l.rejected).reduce((s, l) => s + l.insurerShare, 0) } });
}

export async function submitClaim(form: FormData): Promise<void> {
  const facility = await facilityOrThrow();
  const id = String(form.get("claimId") ?? "");
  await db().claim.updateMany({ where: { id, facilityId: facility.id, status: "draft" }, data: { status: "submitted", submittedAt: new Date(), reference: String(form.get("reference") ?? "").trim() || null } });
  revalidatePath(`/insurance/claims/${id}`);
}

/** The insurer's payment: paid in full, or partly (the rest stays visible as owed). */
export async function recordClaimPayment(form: FormData): Promise<void> {
  const facility = await facilityOrThrow();
  const id = String(form.get("claimId") ?? "");
  const amount = parseHtg(String(form.get("amount") ?? ""));
  const claim = await db().claim.findFirst({ where: { id, facilityId: facility.id } });
  if (!claim || amount == null || amount < 0) return;
  const paid = (claim.paidAmount ?? 0) + amount;
  await db().claim.update({
    where: { id },
    data: { paidAmount: paid, paidAt: new Date(), status: paid >= claim.claimed ? "paid" : "partly_paid", note: [claim.note, String(form.get("reference") ?? "").trim()].filter(Boolean).join(" · ") || null },
  });
  revalidatePath(`/insurance/claims/${id}`);
}

/** The insurer refused a line: it no longer counts in the amount claimed (the patient's bill is not changed here). */
export async function rejectClaimLine(form: FormData): Promise<void> {
  const facility = await facilityOrThrow();
  const lineId = String(form.get("lineId") ?? "");
  const line = await db().claimLine.findFirst({ where: { id: lineId, claim: { facilityId: facility.id } } });
  if (!line) return;
  const rejected = form.get("rejected") === "1";
  await db().claimLine.update({ where: { id: lineId }, data: { rejected, rejectReason: rejected ? String(form.get("reason") ?? "").trim() || null : null } });
  await recount(line.claimId);
  revalidatePath(`/insurance/claims/${line.claimId}`);
}
