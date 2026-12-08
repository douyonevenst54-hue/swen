import { buildCases, type SurveillanceCase } from "@swen/core";
import type { Db } from "./db";
import { toSurveillance } from "./sync";

/** Cases opened in the last `days` days, with all their steps. */
export async function loadCases(db: Db, facilityId: string, days = 60, now = new Date()): Promise<SurveillanceCase[]> {
  const since = new Date(now.getTime() - days * 86_400_000);
  const opened = await db.surveillanceEvent.findMany({ where: { facilityId, kind: "opened", createdAt: { gte: since } }, select: { caseId: true } });
  if (!opened.length) return [];
  const rows = await db.surveillanceEvent.findMany({ where: { facilityId, caseId: { in: opened.map((o) => o.caseId) } }, orderBy: { createdAt: "asc" } });
  return buildCases(rows.map(toSurveillance), now);
}
