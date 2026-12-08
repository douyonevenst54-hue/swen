import { monthReportCsv } from "@swen/core";
import { isAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { logExport } from "@/lib/export-log";
import { currentFacility } from "@/lib/facility";
import { loadMonthReport } from "@/lib/mspp";

export const dynamic = "force-dynamic";

const esc = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/^(.*[",\n].*)$/s, (x) => `"${x.replace(/"/g, '""')}"`);

/** The monthly MSPP report as CSV (counts only, no names). */
export async function GET(req: Request) {
  if (!(await isAdmin())) return new Response("Unauthorized", { status: 401 });
  const { facility } = await currentFacility();
  if (!facility) return new Response("No facility", { status: 404 });
  const month = new URL(req.url).searchParams.get("month") ?? "";
  const r = await loadMonthReport(db(), facility.id, month);
  if (!r) return new Response("Bad month (YYYY-MM)", { status: 400 });
  const rows = monthReportCsv(r);
  await logExport(facility.id, "mspp_month", month, rows.length - 1);
  return new Response("﻿" + rows.map((row) => row.map(esc).join(",")).join("\n"), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="swen-mspp-${month}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
