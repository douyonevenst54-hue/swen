import { describe, expect, it } from "vitest";
import { cashDifference, formatHtg, parseHtg, paymentsForClosing, receiptNumber, summarizeBill, totalsByMethod, voidedIds } from "../src/billing";
import { ChargeSchema, PaymentSchema, type Payment } from "../src/schemas";

describe("money in gourdes", () => {
  it("formats centimes the way receipts show them", () => {
    expect(formatHtg(125000)).toBe("1 250 HTG");
    expect(formatHtg(125050)).toBe("1 250,50 HTG");
    expect(formatHtg(500)).toBe("5 HTG");
    expect(formatHtg(-2500)).toBe("−25 HTG");
    expect(formatHtg(100000000, { currency: false })).toBe("1 000 000");
  });
  it("reads what a cashier types", () => {
    expect(parseHtg("1250")).toBe(125000);
    expect(parseHtg("1 250")).toBe(125000);
    expect(parseHtg("1250,5")).toBe(125050);
    expect(parseHtg("1250.50 HTG")).toBe(125050);
    expect(parseHtg("12,345")).toBeNull();
    expect(parseHtg("-5")).toBeNull();
    expect(parseHtg("abc")).toBeNull();
    expect(parseHtg("")).toBeNull();
  });
});

const by = crypto.randomUUID();
const patientId = crypto.randomUUID();
const pay = (over: Partial<Payment>): Payment =>
  PaymentSchema.parse({ id: crypto.randomUUID(), patientId, amount: 0, method: "cash", receiptNo: "R-1", createdAt: "2026-12-07T14:00:00Z", createdBy: by, ...over });

describe("a patient's bill", () => {
  const consult = ChargeSchema.parse({
    id: crypto.randomUUID(), patientId, code: "CONS-GEN", description: "Konsiltasyon", quantity: 1, unitPrice: 50000, amount: 50000, source: "checkin",
    createdAt: "2026-12-07T13:00:00Z", createdBy: by,
  });
  const drug = { ...consult, id: crypto.randomUUID(), code: "AMOX", description: "Amoxicillin", quantity: 3, unitPrice: 2500, amount: 7500, source: "pharmacy" as const };
  const cancelDrug = { ...drug, id: crypto.randomUUID(), quantity: -3, amount: -7500, voidsId: drug.id, reason: "Pa bay" };

  it("adds charges, nets cancellations, and separates waivers from money received", () => {
    const payments = [pay({ amount: 30000 }), pay({ amount: 5000, method: "waiver", reason: "Endijan" })];
    expect(summarizeBill([consult, drug, cancelDrug], payments)).toEqual({ charged: 50000, insurer: 0, patientShare: 50000, paid: 30000, waived: 5000, balance: 15000 });
    expect(voidedIds([consult, drug, cancelDrug])).toEqual(new Set([drug.id]));
  });

  it("totals a cashier's day by method, and only since their last closing", () => {
    const mine = [
      pay({ amount: 50000, createdAt: "2026-12-07T09:00:00Z" }),
      pay({ amount: 20000, method: "moncash", reference: "MC123", createdAt: "2026-12-07T10:00:00Z" }),
      pay({ amount: 10000, createdAt: "2026-12-07T11:00:00Z" }),
      pay({ amount: -10000, createdAt: "2026-12-07T11:05:00Z", reason: "Erè" }),
    ];
    const other = pay({ amount: 99900, createdBy: crypto.randomUUID(), createdAt: "2026-12-07T10:30:00Z" });
    const covered = paymentsForClosing([...mine, other], by, { to: "2026-12-07T09:30:00Z" }, "2026-12-07T18:00:00Z");
    expect(covered).toHaveLength(3);
    const totals = totalsByMethod(covered);
    expect(totals.cash).toBe(0);
    expect(totals.moncash).toBe(20000);
    expect(cashDifference({ expected: totals, countedCash: 500 })).toBe(500);
  });

  it("makes receipt numbers from the tablet's own series", () => {
    expect(receiptNumber("ab12cd34-0000-4000-8000-000000000000", 7)).toBe("R-AB12CD-00007");
  });
});
