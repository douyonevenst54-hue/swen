import { describe, expect, it } from "vitest";
import { bodyState, certificateNumber, custodyState, evidenceChain } from "../src/legal";

const at = (h: number) => new Date(Date.UTC(2026, 11, 8, 10) + h * 3_600_000).toISOString();
const ev = (kind: string, h: number, extra: object = {}) => ({ kind, createdAt: at(h), item: null, personName: null, sealNumber: null, ...extra }) as never;

describe("death, body and custody", () => {
  it("follows the body; an unnatural death needs clearance before release; unclaimed and family alerts", () => {
    const natural = { diedAt: at(0), manner: "natural" as const };
    expect(bodyState(natural, [], new Date(at(25)))).toMatchObject({ place: "ward", releasable: true, familyLate: true, unclaimed: false });
    const s = bodyState(natural, [ev("family_notified", 2), ev("body_to_mortuary", 3, { item: "Tiwa 2" })], new Date(at(80)));
    expect(s).toMatchObject({ place: "mortuary", mortuarySpot: "Tiwa 2", familyLate: false, unclaimed: true });
    const homicide = { diedAt: at(0), manner: "homicide" as const };
    expect(bodyState(homicide, [], new Date(at(1))).releasable).toBe(false);
    expect(bodyState(homicide, [ev("authority_clearance", 5)], new Date(at(6))).releasable).toBe(true);
    const done = bodyState(homicide, [ev("authority_clearance", 5), ev("body_released", 6, { personName: "Pòl" })], new Date(at(100)));
    expect(done).toMatchObject({ place: "released", releasedTo: "Pòl", unclaimed: false, releasable: false });
  });

  it("tracks who holds each piece of evidence, and overdue restraint checks", () => {
    const chain = evidenceChain([ev("evidence_collected", 1, { item: "Bal", sealNumber: "S-1" }), ev("evidence_collected", 1, { item: "Rad", sealNumber: "S-2" }), ev("evidence_handed", 3, { item: "Bal", sealNumber: "S-1", personName: "Ofisye Jan" })]);
    expect(chain.map((c) => [c.item, c.heldBy])).toEqual([["Bal", "Ofisye Jan"], ["Rad", null]]);
    const c = { restrictions: ["restrained" as const], closedAt: null, openedAt: at(0) };
    expect(custodyState(c, [], new Date(at(1))).checkOverdueMin).toBeNull();
    expect(custodyState(c, [], new Date(at(3))).checkOverdueMin).toBe(60);
    expect(custodyState(c, [ev("restraint_check", 2.5)], new Date(at(3))).checkOverdueMin).toBeNull();
    expect(custodyState({ ...c, restrictions: ["guard_present"] }, [], new Date(at(9))).checkOverdueMin).toBeNull();
    expect(certificateNumber({ id: "3f9a1c00-0000-4000-8000-000000000000", diedAt: at(0) })).toBe("DC-2026-3F9A1C");
  });
});
