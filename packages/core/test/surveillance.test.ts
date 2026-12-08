import { describe, expect, it } from "vitest";
import { buildCases, epiWeek, findClusters, needsAction, surveillanceRule, weeklyCounts } from "../src/surveillance";

const doc = "00000000-0000-4000-8000-00000000000d";
const at = (iso: string) => iso;
let n = 0;
const id = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
function opened(patientId: string, trigger: string, createdAt: string, caseId = id()) {
  return { id: id(), caseId, patientId, kind: "opened" as const, trigger, label: trigger, createdAt, createdBy: doc };
}

describe("surveillance", () => {
  it("knows the rules for diseases and warning signs", () => {
    expect(surveillanceRule("a00.9")).toEqual({ priority: "immediate", isolation: "enteric" });
    expect(surveillanceRule("syn:chronic_cough")?.priority).toBe("weekly");
    expect(surveillanceRule("J18.9")).toBeNull();
  });

  it("climbs the ladder until someone declares the case, and keeps MSPP due for immediate diseases", () => {
    const p = id();
    const o = opened(p, "A00.9", at("2026-12-08T08:00:00.000Z"));
    const t = (h: number) => new Date(Date.parse(o.createdAt) + h * 3_600_000);
    expect(buildCases([o], t(1))[0]!.level).toBe("doctor");
    expect(buildCases([o], t(2))[0]!.level).toBe("focal");
    expect(buildCases([o], t(6))[0]!.level).toBe("director");
    const declared = { ...o, id: id(), kind: "declared" as const, createdAt: t(3).toISOString() };
    const c = buildCases([o, declared], t(7))[0]!;
    expect(c.level).toBeNull();
    expect(c.msppDue).toBe(true);
    expect(needsAction(c)).toBe(true);
    const mspp = { ...o, id: id(), kind: "mspp_notified" as const, createdAt: t(8).toISOString() };
    expect(needsAction(buildCases([o, declared, mspp], t(9))[0]!)).toBe(false);
    const ruledOut = { ...o, id: id(), kind: "closed" as const, outcome: "ruled_out" as const, createdAt: t(4).toISOString() };
    expect(needsAction(buildCases([o, ruledOut], t(9))[0]!)).toBe(false);
  });

  it("finds clusters by person, not by record, and counts by epi week", () => {
    const now = new Date("2026-12-10T12:00:00.000Z");
    const a = id(), b = id(), c = id();
    const events = [
      opened(a, "B54", "2026-12-08T08:00:00.000Z"),
      opened(a, "B54", "2026-12-08T09:00:00.000Z"), // same person again
      opened(b, "B54", "2026-12-09T08:00:00.000Z"),
      opened(c, "B05.9", "2026-12-09T08:00:00.000Z"),
    ];
    const cases = buildCases(events, now);
    expect(findClusters(cases, now)).toEqual([]);
    const more = buildCases([...events, opened(c, "B54", "2026-12-10T08:00:00.000Z"), opened(b, "B05.9", "2026-12-10T08:00:00.000Z")], now);
    expect(findClusters(more, now).map((x) => [x.trigger, x.count])).toEqual([["B54", 3], ["B05.9", 2]]);
    expect(epiWeek(new Date("2026-12-08T00:00:00Z"))).toBe("2026-W50");
    expect(epiWeek(new Date("2027-01-01T00:00:00Z"))).toBe("2026-W53");
    const w = weeklyCounts(cases, ["2026-W49", "2026-W50"]);
    expect(w.find((r) => r.trigger === "B54")?.counts).toEqual([0, 3]);
  });
});
