/**
 * Billing arithmetic, shared by the tablet, the server and the dashboard.
 *
 * Amounts are integers in centimes (1 HTG = 100 centimes). Records are
 * append-only: a cancelled line stays on the bill next to the line that
 * cancels it, so the history is never lost.
 */
import type { CashClosing, Charge, Payment, PaymentMethod } from "./schemas";

export const PAYMENT_METHODS: PaymentMethod[] = ["cash", "moncash", "natcash", "card", "transfer", "waiver"];

/** Methods that need a transaction number. */
export const NEEDS_REFERENCE: ReadonlySet<PaymentMethod> = new Set(["moncash", "natcash", "card", "transfer"]);

/** "1 250,50 HTG": French-style grouping, as on Haitian receipts. Whole gourdes drop the decimals. */
export function formatHtg(centimes: number, opts: { currency?: boolean } = {}): string {
  const negative = centimes < 0;
  const abs = Math.abs(Math.round(centimes));
  const whole = Math.floor(abs / 100);
  const cents = abs % 100;
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const body = cents ? `${grouped},${String(cents).padStart(2, "0")}` : grouped;
  return `${negative ? "−" : ""}${body}${opts.currency === false ? "" : " HTG"}`;
}

/**
 * Parse what a cashier types ("1250", "1 250", "1250,50", "1250.5") into centimes.
 * Returns null for anything that is not a plain amount.
 */
export function parseHtg(text: string): number | null {
  const t = text.replace(/[\s ]|htg|g\b/gi, "").replace(",", ".");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}

export function lineAmount(quantity: number, unitPrice: number): number {
  return quantity * unitPrice;
}

/** IDs of records that have been cancelled by a later record. */
export function voidedIds(records: { id: string; voidsId?: string | null }[]): Set<string> {
  return new Set(records.map((r) => r.voidsId).filter((x): x is string => !!x));
}

export interface BillSummary {
  /** Sum of all charges, cancellations included (so cancelled lines net to zero). */
  charged: number;
  /** The part insurers pay (claimed from them, not asked of the patient). */
  insurer: number;
  /** What the patient pays: charged minus the insurers' part. */
  patientShare: number;
  /** Money received, waivers excluded. */
  paid: number;
  /** Fees waived. */
  waived: number;
  /** What the patient still owes of their share; negative means the facility owes the patient. */
  balance: number;
}

export function summarizeBill(charges: Pick<Charge, "amount" | "insurerShare">[], payments: Pick<Payment, "amount" | "method">[]): BillSummary {
  const charged = charges.reduce((s, c) => s + c.amount, 0);
  const insurer = charges.reduce((s, c) => s + (c.insurerShare ?? 0), 0);
  const waived = payments.filter((p) => p.method === "waiver").reduce((s, p) => s + p.amount, 0);
  const paid = payments.filter((p) => p.method !== "waiver").reduce((s, p) => s + p.amount, 0);
  return { charged, insurer, patientShare: charged - insurer, paid, waived, balance: charged - insurer - paid - waived };
}

/** Totals per method for the payments a cashier took in a period (cancellations net out). */
export function totalsByMethod(payments: Pick<Payment, "amount" | "method">[]): Record<PaymentMethod, number> {
  const out = Object.fromEntries(PAYMENT_METHODS.map((m) => [m, 0])) as Record<PaymentMethod, number>;
  for (const p of payments) out[p.method] += p.amount;
  return out;
}

/** The payments a cash closing covers: this cashier's, after their previous closing. */
export function paymentsForClosing(payments: Payment[], cashierId: string, previous: Pick<CashClosing, "to"> | null | undefined, until: string): Payment[] {
  const from = previous?.to ?? "";
  return payments.filter((p) => p.createdBy === cashierId && p.createdAt > from && p.createdAt <= until);
}

/** Counted cash minus expected cash: positive = more cash in the drawer than recorded. */
export function cashDifference(closing: Pick<CashClosing, "expected" | "countedCash">): number {
  return closing.countedCash - (closing.expected.cash ?? 0);
}

/** Next receipt number for a tablet: R-<6 characters of the device id>-<counter>. */
export function receiptNumber(deviceId: string, counter: number): string {
  return `R-${deviceId.replace(/-/g, "").slice(0, 6).toUpperCase()}-${String(counter).padStart(5, "0")}`;
}
