import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { localDay } from "@swen/core";
import { arrive, book, markMissed } from "../src/lib/appointments";
import { billFor } from "../src/lib/billing";
import { SwenDb } from "../src/lib/db";
import { appointmentsOn, checkIn, openVisitFor, savePatient, upcomingFor, updateVisit } from "../src/lib/repo";
import type { Session } from "../src/lib/session";

async function setup() {
  const db = new SwenDb(`appt-${Math.random()}`);
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const reception = { staff: { id: crypto.randomUUID(), name: "R", role: "reception", active: true }, key, device: {} } as unknown as Session;
  await db.prices.put({ id: crypto.randomUUID(), code: "CONS", name: "Konsiltasyon jeneral", category: "consultation", price: 50_000, active: true, updatedAt: new Date().toISOString(), dirty: 0 } as never);
  const p = await savePatient(reception, { ward: "", givenName: "Lina", familyName: "Pòl", sex: "F", birthYear: 1995 }, db);
  return { db, reception, p };
}
/** A time on a Haiti calendar day (the app groups appointments by Haiti days, whatever the test machine's zone). */
const at = (daysFromNow: number, h: number) => {
  const day = localDay(new Date(Date.now() + daysFromNow * 86_400_000));
  return new Date(`${day}T${String(h).padStart(2, "0")}:00:00-05:00`).toISOString();
};

describe("appointments", () => {
  it("books once per day, lists the day and the patient's next ones; arriving joins the queue and charges like a walk-in", async () => {
    const { db, reception, p } = await setup();
    const first = await book(reception, p.id, { scheduledFor: at(0, 9), service: "Konsiltasyon jeneral" }, db);
    expect(first.existing).toBe(false);
    expect((await book(reception, p.id, { scheduledFor: at(0, 15), service: "Konsiltasyon jeneral" }, db)).existing).toBe(true);
    await book(reception, p.id, { scheduledFor: at(7, 10), service: "Konsiltasyon jeneral" }, db);
    expect((await appointmentsOn(localDay(new Date()), db)).map((v) => v.id)).toEqual([first.visit.id]);
    expect((await upcomingFor(p.id, db)).length).toBe(2);

    const v = await arrive(reception, first.visit, db);
    expect(v).toMatchObject({ status: "waiting" });
    expect(v?.arrivedAt).toBeTruthy();
    expect((await openVisitFor(p.id, db))?.id).toBe(first.visit.id);
    expect((await billFor(p.id, db)).summary.charged).toBe(50_000);
  });

  it("a no-show can still arrive late; a walk-in already in the queue closes the booking without a second charge", async () => {
    const { db, reception, p } = await setup();
    const { visit } = await book(reception, p.id, { scheduledFor: at(0, 7), service: "Konsiltasyon jeneral" }, db);
    expect((await markMissed(reception, visit.id, db))?.status).toBe("missed");
    expect((await updateVisit(reception, visit.id, { status: "waiting" }, db))?.status).toBe("waiting");

    const other = await setup();
    const b = await book(other.reception, other.p.id, { scheduledFor: at(0, 11), service: "Konsiltasyon jeneral" }, other.db);
    const walkIn = await checkIn(other.reception, other.p.id, { kind: "outpatient", service: "Konsiltasyon jeneral" }, other.db);
    expect((await arrive(other.reception, b.visit, other.db))?.id).toBe(walkIn.id);
    expect((await other.db.visits.get(b.visit.id))?.status).toBe("cancelled");
    expect((await billFor(other.p.id, other.db)).summary.charged).toBe(0); // the walk-in itself was not charged in this test, and arrival adds nothing
  });
});
