/** Appointments: booking, arrival (joins the queue and is charged like a walk-in), no-show. */
import { localDay, type Role, type Visit } from "@swen/core";
import { chargeCheckIn } from "./billing";
import { localDb, type SwenDb } from "./db";
import { bookVisit, openVisitFor, updateVisit } from "./repo";
import type { Session } from "./session";

export const BOOKING_ROLES: ReadonlySet<Role> = new Set(["reception", "nurse", "doctor", "supervisor"]);

/** Books an appointment. Returns the existing one when the patient already has one that day. */
export async function book(session: Session, patientId: string, input: { scheduledFor: string; service: string; note?: string | null }, db: SwenDb = localDb()): Promise<{ visit: Visit; existing: boolean }> {
  const day = localDay(input.scheduledFor);
  const same = await db.visits.where("patientId").equals(patientId).filter((v) => v.status === "booked" && !!v.scheduledFor && localDay(v.scheduledFor) === day).first();
  if (same) return { visit: same, existing: true };
  return { visit: await bookVisit(session, patientId, input, db), existing: false };
}

/** The patient came: the appointment becomes a visit in the queue, with the same charge as a walk-in. */
export async function arrive(session: Session, visit: Pick<Visit, "id" | "patientId" | "service">, db: SwenDb = localDb()): Promise<Visit | null> {
  const open = await openVisitFor(visit.patientId, db);
  // Already in the queue today (walked in before their slot): keep that visit, close the booking.
  if (open && open.id !== visit.id && open.status !== "booked") {
    await updateVisit(session, visit.id, { status: "cancelled", note: "arrived_as_walk_in" }, db);
    return open;
  }
  const v = await updateVisit(session, visit.id, { status: "waiting" }, db);
  if (v) await chargeCheckIn(session, v.patientId, v.id, v.service, db);
  return v;
}

export function markMissed(session: Session, visitId: string, db: SwenDb = localDb()) {
  return updateVisit(session, visitId, { status: "missed" }, db);
}

export function cancelAppointment(session: Session, visitId: string, db: SwenDb = localDb()) {
  return updateVisit(session, visitId, { status: "cancelled" }, db);
}
