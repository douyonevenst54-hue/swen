"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseHtg, PriceCategory } from "@swen/core";
import type { FormState } from "@/app/actions";
import { requireAdmin } from "@/lib/admin";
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

const PriceForm = z.object({
  code: z
    .string()
    .trim()
    .min(1)
    .max(30)
    .transform((s) => s.toUpperCase().replace(/\s+/g, "-")),
  name: z.string().trim().min(1).max(120),
  category: PriceCategory,
  price: z.string(),
});

/** Add a line to the facility's price list. Prices are typed in gourdes and stored in centimes. */
export async function createPrice(_: FormState, form: FormData): Promise<FormState> {
  const facility = await facilityOrThrow();
  const { t } = await getI18n();
  const parsed = PriceForm.safeParse(Object.fromEntries(form));
  const price = parsed.success ? parseHtg(parsed.data.price) : null;
  if (!parsed.success || price == null) return fail(t("dash.invalid", { problems: parsed.success ? t("dash.billing.price") : parsed.error.issues.map((i) => i.path.join(".")).join(", ") }));
  const clash = await db().servicePrice.findFirst({ where: { facilityId: facility.id, code: parsed.data.code }, select: { id: true } });
  if (clash) return fail(t("dash.invalid", { problems: `${t("dash.billing.code")} ${parsed.data.code}` }));
  await withFacilityLock(db(), facility.id, (tx) =>
    tx.servicePrice.create({ data: { id: randomUUID(), facilityId: facility.id, code: parsed.data.code, name: parsed.data.name, category: parsed.data.category, price, updatedAt: new Date() } }),
  );
  revalidatePath("/billing");
  return ok(`${t("dash.saved")} ${parsed.data.code}`);
}

/** Change a price. Bills already made keep the price they were made with. */
export async function updatePrice(form: FormData): Promise<void> {
  const facility = await facilityOrThrow();
  const id = String(form.get("priceId") ?? "");
  const price = parseHtg(String(form.get("price") ?? ""));
  if (!id || price == null) return;
  await withFacilityLock(db(), facility.id, (tx) => tx.servicePrice.update({ where: { id, facilityId: facility.id }, data: { price, updatedAt: new Date() } }));
  revalidatePath("/billing");
}

export async function togglePrice(form: FormData): Promise<void> {
  const facility = await facilityOrThrow();
  const id = String(form.get("priceId") ?? "");
  const row = await db().servicePrice.findFirst({ where: { id, facilityId: facility.id }, select: { active: true } });
  if (!row) return;
  await withFacilityLock(db(), facility.id, (tx) => tx.servicePrice.update({ where: { id }, data: { active: !row.active, updatedAt: new Date() } }));
  revalidatePath("/billing");
}

/** Set (or clear, with an empty field) the unit price of a medicine or supply. */
export async function updateItemPrice(form: FormData): Promise<void> {
  const facility = await facilityOrThrow();
  const id = String(form.get("itemId") ?? "");
  const raw = String(form.get("price") ?? "").trim();
  const price = raw === "" ? null : parseHtg(raw);
  if (!id || (raw !== "" && price == null)) return;
  await withFacilityLock(db(), facility.id, (tx) => tx.item.update({ where: { id, facilityId: facility.id }, data: { price, updatedAt: new Date() } }));
  revalidatePath("/billing");
}
