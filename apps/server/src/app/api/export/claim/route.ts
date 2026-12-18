import { isAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { logExport } from "@/lib/export-log";
import { currentFacility } from "@/lib/facility";

export const dynamic = "force-dynamic";

const esc = (v: unknown) => {
  if (v == null) return "";
  let s = v instanceof Date ? v.toISOString() : String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const htg = (c: number) => (c / 100).toFixed(2);
/** "2026-12-17 22:06" in Haiti time, as the insurer will read it. */
const haiti = (d: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Port-au-Prince", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(d);

/** One claim's lines as CSV, for the insurer (names, member numbers, amounts in HTG). */
export async function GET(req: Request) {
  if (!(await isAdmin())) return new Response("Unauthorized", { status: 401 });
  const { facility } = await currentFacility();
  if (!facility) return new Response("No facility", { status: 404 });
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Bad id", { status: 400 });
  const claim = await db().claim.findFirst({ where: { id, facilityId: facility.id }, include: { lines: { orderBy: { date: "asc" } } } });
  if (!claim) return new Response("Not found", { status: 404 });
  const insurer = await db().insurer.findUnique({ where: { id: claim.insurerId } });
  const people = new Map((await db().patient.findMany({ where: { facilityId: facility.id, id: { in: [...new Set(claim.lines.map((l) => l.patientId))] } } })).map((p) => [p.id, p]));
  const header = ["facility", "insurer", "period", "date", "patient_number", "family_name", "given_name", "sex", "birth_year", "member_number", "code", "description", "quantity", "amount_htg", "insurer_share_htg", "rejected", "reject_reason"];
  const lines = [header.join(",")];
  for (const l of claim.lines) {
    const p = people.get(l.patientId);
    lines.push(
      [facility.name, insurer?.name, claim.period, haiti(l.date), p?.number, p?.familyName, p?.givenName, p?.sex, p?.birthYear, l.memberNumber, l.code, l.description, l.quantity, htg(l.amount), htg(l.insurerShare), l.rejected ? "yes" : "", l.rejectReason]
        .map(esc)
        .join(","),
    );
  }
  await logExport(facility.id, "insurance_claim", `${insurer?.code ?? ""} ${claim.period}`, claim.lines.length);
  return new Response("\ufeff" + lines.join("\n"), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="swen-claim-${insurer?.code ?? "insurer"}-${claim.period}.csv"`, "Cache-Control": "no-store" },
  });
}
