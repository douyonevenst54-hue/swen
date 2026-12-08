import { bodyState, custodyState } from "@swen/core";
import type { Db } from "./db";
import { toDeath, toLegalCase, toLegalEvent } from "./sync";

/** Bodies still here, open legal cases, and the alerts (unclaimed bodies, overdue restraint checks). */
export async function legalOverview(db: Db, facilityId: string, now = new Date()) {
  const [deaths, cases] = await Promise.all([
    db.death.findMany({ where: { facilityId, diedAt: { gte: new Date(now.getTime() - 90 * 86_400_000) } }, orderBy: { diedAt: "desc" } }),
    db.legalCase.findMany({ where: { facilityId, closedAt: null }, orderBy: { openedAt: "desc" } }),
  ]);
  const ids = [...deaths.map((d) => d.id), ...cases.map((c) => c.id)];
  const events = ids.length ? (await db.legalEvent.findMany({ where: { facilityId, caseId: { in: ids } }, orderBy: { createdAt: "asc" } })).map(toLegalEvent) : [];
  const evFor = (id: string) => events.filter((e) => e.caseId === id);
  const withBody = deaths.map(toDeath).map((d) => ({ death: d, body: bodyState(d, evFor(d.id), now) }));
  const custody = cases.filter((c) => c.type === "custody").map(toLegalCase).map((c) => ({ c, state: custodyState(c, evFor(c.id), now) }));
  const medicoLegal = cases.filter((c) => c.type === "medico_legal").map(toLegalCase);
  const alerts = withBody.filter((x) => x.body.unclaimed).length + custody.filter((x) => x.state.checkOverdueMin != null).length;
  return { deaths: withBody, custody, medicoLegal, alerts };
}
