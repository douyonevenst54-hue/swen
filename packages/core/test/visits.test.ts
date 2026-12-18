import { describe, expect, it } from "vitest";

describe("appointments", () => {
  it("lets a booking be missed, then arrive late or be booked again", async () => {
    const { canMove, scheduleSummary, noShowRate } = await import("../src/visits");
    expect(canMove("booked", "missed")).toBe(true);
    expect(canMove("missed", "waiting")).toBe(true);
    expect(canMove("missed", "booked")).toBe(true);
    expect(canMove("missed", "done")).toBe(false);
    const at = (d: number) => new Date(Date.UTC(2026, 11, d, 14)).toISOString();
    const visits = [
      { status: "booked" as const, scheduledFor: at(20) },
      { status: "missed" as const, scheduledFor: at(10) },
      { status: "done" as const, scheduledFor: at(10) },
      { status: "waiting" as const, scheduledFor: at(10) },
      { status: "cancelled" as const, scheduledFor: at(10) },
      { status: "done" as const, scheduledFor: null },
    ];
    expect(scheduleSummary(visits)).toEqual({ booked: 1, arrived: 2, missed: 1, cancelled: 1 });
    expect(noShowRate(visits, new Date(Date.UTC(2026, 11, 15)))).toBeCloseTo(1 / 3);
    expect(noShowRate([], new Date())).toBeNull();
  });
});
