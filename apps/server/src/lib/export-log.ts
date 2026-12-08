import { randomUUID } from "node:crypto";
import { headers } from "next/headers";
import { db } from "./db";

/** Records an export of patient data (kind, scope, row count, IP, browser). Never blocks the export. */
export async function logExport(facilityId: string, kind: string, scope: string | null, rows: number | null): Promise<void> {
  try {
    const h = await headers();
    const ip = (h.get("x-forwarded-for") ?? "").split(",")[0]!.trim() || h.get("x-real-ip") || null;
    await db().exportLog.create({ data: { id: randomUUID(), facilityId, kind, scope, rows, ip, userAgent: h.get("user-agent")?.slice(0, 300) ?? null } });
  } catch (e) {
    console.error("export log failed", e);
  }
}
