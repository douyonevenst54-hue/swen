/**
 * Sync service. Pure functions over a Prisma client so they can be tested
 * against a real Postgres without the HTTP layer.
 */
import {
  ageInYears,
  computeMews,
  incomingWins,
  RETRYABLE_REASONS,
  resolveMewsConfig,
  type Equipment,
  type Escalation,
  type Item,
  type Observation,
  type Patient,
  type PullResponse,
  type PushRequest,
  type PushResponse,
  type RejectReason,
  type PushRequestInput,
  PushRequestSchema,
  type Staff,
  type StockMovement,
  type Visit,
  type ServicePrice,
  type Charge,
  type Payment,
  type CashClosing,
  type ClinicalNote,
  type Diagnosis,
  type Allergy,
  type Prescription,
  type SurveillanceEvent,
  type LabOrder,
  type Admission,
  type Death,
  type Insurer,
  type Coverage,
  type LegalCase,
  type LegalEvent,
  type MedAdministration,
  type LabResult,
  labFlag,
  labTest,
  NEEDS_REFERENCE,
} from "@swen/core";
import type { Db } from "./db";

/** Interactive transaction client. */
export type Tx = Parameters<Parameters<Db["$transaction"]>[0]>[0];

/**
 * Run `fn` in a transaction holding the facility's write lock. Writes for one
 * facility are serialized, so `seq` values become visible in order and a
 * device's pull cursor can never skip a row that commits late.
 */
export async function withFacilityLock<T>(db: Db, facilityId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${facilityId}::text, 0))`;
      return fn(tx);
    },
    { maxWait: 10_000, timeout: 30_000 },
  );
}

export interface DeviceContext {
  facilityId: string;
  deviceId: string;
}

type Rejected = PushResponse["rejected"][number];

function reject(list: Rejected[], id: string, reason: RejectReason) {
  list.push({ id, reason, retryable: RETRYABLE_REASONS.has(reason) });
}

const d = (iso: string) => new Date(iso);
/** Device clocks can be far in the future; such an edit must not win every later one. */
export const MAX_CLOCK_SKEW_MS = 5 * 60_000;
const clampFuture = (iso: string, now: Date) => new Date(Math.min(Date.parse(iso), now.getTime() + MAX_CLOCK_SKEW_MS));
const dn = (iso: string | null | undefined) => (iso ? new Date(iso) : null);

export async function pushChanges(db: Db, ctx: DeviceContext, input: PushRequestInput, now: Date = new Date()): Promise<PushResponse> {
  // Fill in the lists a caller left out (the route has already validated real requests).
  const body: PushRequest = PushRequestSchema.parse(input);
  const accepted: string[] = [];
  const rejected: Rejected[] = [];

  await withFacilityLock(db, ctx.facilityId, async (tx) => {
    const facility = await tx.facility.findUniqueOrThrow({ where: { id: ctx.facilityId }, select: { mewsConfig: true } });
    const mewsConfig = resolveMewsConfig(facility.mewsConfig);
    const staffRows = await tx.staff.findMany({ where: { facilityId: ctx.facilityId }, select: { id: true, role: true } });
    const staffIds = new Set(staffRows.map((s) => s.id));
    const staffRole = new Map(staffRows.map((s) => [s.id, s.role as string]));

    // ---- Patients (last-write-wins) ----------------------------------------
    const patientIdsInFacility = new Set<string>();
    if (body.patients.length) {
      const existing = new Map(
        (await tx.patient.findMany({ where: { id: { in: body.patients.map((p) => p.id) } }, select: { id: true, facilityId: true, updatedAt: true } })).map((p) => [p.id, p]),
      );
      for (const p of body.patients) {
        const ex = existing.get(p.id);
        if (ex && ex.facilityId !== ctx.facilityId) {
          reject(rejected, p.id, "other_facility");
          continue;
        }
        if (!staffIds.has(p.updatedBy)) {
          reject(rejected, p.id, "unknown_staff");
          continue;
        }
        const data = {
          ward: p.ward,
          bed: p.bed ?? null,
          mrn: p.mrn ?? null,
          givenName: p.givenName,
          familyName: p.familyName,
          otherNames: p.otherNames ?? null,
          sex: p.sex,
          birthYear: p.birthYear ?? null,
          birthDate: p.birthDate ?? null,
          birthDatePrecision: p.birthDatePrecision ?? null,
          isPregnant: p.isPregnant,
          phone: p.phone ?? null,
          motherName: p.motherName ?? null,
          commune: p.commune ?? null,
          address: p.address ?? null,
          nationalId: p.nationalId ?? null,
          emergencyName: p.emergencyName ?? null,
          emergencyRelation: p.emergencyRelation ?? null,
          emergencyPhone: p.emergencyPhone ?? null,
          // `number` is never taken from a device: the server issues it.
          notes: p.notes ?? null,
          dischargedAt: dn(p.dischargedAt),
          updatedAt: clampFuture(p.updatedAt, now),
          updatedBy: p.updatedBy,
          deviceId: ctx.deviceId,
        };
        if (!ex) {
          await tx.patient.create({ data: { id: p.id, facilityId: ctx.facilityId, createdAt: d(p.createdAt), ...data } });
        } else if (incomingWins(ex.updatedAt, data.updatedAt)) {
          await tx.patient.update({ where: { id: p.id }, data });
        } else {
          // The server copy is newer. Touch it so its seq moves past every device's
          // cursor: the device that sent the older copy will pull the newer one back.
          await tx.patient.update({ where: { id: p.id }, data: { updatedAt: ex.updatedAt } });
        }
        accepted.push(p.id);
        patientIdsInFacility.add(p.id);
      }
      await assignPatientNumbers(tx, ctx.facilityId, [...patientIdsInFacility]);
    }

    // ---- Visits (last-write-wins) ------------------------------------------
    if (body.visits.length) {
      const existing = new Map(
        (await tx.visit.findMany({ where: { id: { in: body.visits.map((v) => v.id) } }, select: { id: true, facilityId: true, patientId: true, updatedAt: true } })).map((v) => [v.id, v]),
      );
      const patientsHere = new Set(
        (await tx.patient.findMany({ where: { facilityId: ctx.facilityId, id: { in: [...new Set(body.visits.map((v) => v.patientId))] } }, select: { id: true } })).map((p) => p.id),
      );
      for (const v of body.visits) {
        const ex = existing.get(v.id);
        if (ex && (ex.facilityId !== ctx.facilityId || ex.patientId !== v.patientId)) {
          reject(rejected, v.id, "other_facility");
          continue;
        }
        if (!patientsHere.has(v.patientId)) {
          reject(rejected, v.id, "unknown_patient");
          continue;
        }
        if (!staffIds.has(v.createdBy) || !staffIds.has(v.updatedBy)) {
          reject(rejected, v.id, "unknown_staff");
          continue;
        }
        const data = {
          kind: v.kind,
          service: v.service,
          status: v.status,
          scheduledFor: dn(v.scheduledFor),
          arrivedAt: dn(v.arrivedAt),
          endedAt: dn(v.endedAt),
          triageColor: v.triageColor ?? null,
          chiefComplaint: v.chiefComplaint ?? null,
          assignedTo: v.assignedTo && staffIds.has(v.assignedTo) ? v.assignedTo : null,
          note: v.note ?? null,
          updatedAt: clampFuture(v.updatedAt, now),
          updatedBy: v.updatedBy,
          deviceId: ctx.deviceId,
        };
        if (!ex) await tx.visit.create({ data: { id: v.id, facilityId: ctx.facilityId, patientId: v.patientId, createdAt: d(v.createdAt), createdBy: v.createdBy, ...data } });
        else if (incomingWins(ex.updatedAt, data.updatedAt)) await tx.visit.update({ where: { id: v.id }, data });
        else await tx.visit.update({ where: { id: v.id }, data: { updatedAt: ex.updatedAt } }); // re-send newer copy
        accepted.push(v.id);
      }
    }

    // ---- Items (last-write-wins, code unique per facility) -----------------
    if (body.items.length) {
      const existing = new Map(
        (await tx.item.findMany({ where: { id: { in: body.items.map((i) => i.id) } }, select: { id: true, facilityId: true, updatedAt: true } })).map((i) => [i.id, i]),
      );
      for (const it of body.items) {
        const ex = existing.get(it.id);
        if (ex && ex.facilityId !== ctx.facilityId) {
          reject(rejected, it.id, "other_facility");
          continue;
        }
        const clash = await tx.item.findFirst({ where: { facilityId: ctx.facilityId, code: it.code, NOT: { id: it.id } }, select: { id: true } });
        if (clash) {
          reject(rejected, it.id, "duplicate_code");
          continue;
        }
        const data = {
          code: it.code,
          nameHt: it.nameHt,
          nameFr: it.nameFr,
          unit: it.unit,
          category: it.category ?? null,
          minStock: it.minStock,
          active: it.active,
          updatedAt: clampFuture(it.updatedAt, now),
        };
        if (!ex) await tx.item.create({ data: { id: it.id, facilityId: ctx.facilityId, ...data } });
        else if (incomingWins(ex.updatedAt, data.updatedAt)) await tx.item.update({ where: { id: it.id }, data });
        else await tx.item.update({ where: { id: it.id }, data: { updatedAt: ex.updatedAt } }); // re-send newer copy
        accepted.push(it.id);
      }
    }

    // ---- Observations (append-only) ----------------------------------------
    if (body.observations.length) {
      const known = new Set(
        (await tx.observation.findMany({ where: { id: { in: body.observations.map((o) => o.id) } }, select: { id: true, facilityId: true } }))
          .filter((o) => {
            if (o.facilityId === ctx.facilityId) return true;
            reject(rejected, o.id, "other_facility");
            return false;
          })
          .map((o) => o.id),
      );
      const otherFacility = new Set(rejected.map((r) => r.id));
      const patients = new Map(
        (
          await tx.patient.findMany({
            where: { facilityId: ctx.facilityId, id: { in: [...new Set(body.observations.map((o) => o.patientId))] } },
            select: { id: true, birthYear: true, isPregnant: true },
          })
        ).map((p) => [p.id, p]),
      );
      const equipmentIds = new Set(
        (await tx.equipment.findMany({ where: { facilityId: ctx.facilityId }, select: { id: true } })).map((e) => e.id),
      );
      const visitIds = [...new Set(body.observations.map((o) => o.visitId).filter((x): x is string => !!x))];
      const visitPatient = new Map(
        visitIds.length
          ? (await tx.visit.findMany({ where: { facilityId: ctx.facilityId, id: { in: visitIds } }, select: { id: true, patientId: true } })).map((v) => [v.id, v.patientId])
          : [],
      );
      const toCreate = [];
      for (const o of body.observations) {
        if (otherFacility.has(o.id)) continue;
        if (known.has(o.id)) {
          accepted.push(o.id);
          continue;
        }
        const patient = patients.get(o.patientId);
        if (!patient) {
          reject(rejected, o.id, "unknown_patient");
          continue;
        }
        if (!staffIds.has(o.recordedBy)) {
          reject(rejected, o.id, "unknown_staff");
          continue;
        }
        const recordedAt = d(o.recordedAt);
        const mews = computeMews(o, { ageYears: ageInYears(patient.birthYear, recordedAt), isPregnant: patient.isPregnant }, mewsConfig);
        toCreate.push({
          id: o.id,
          facilityId: ctx.facilityId,
          patientId: o.patientId,
          recordedAt,
          recordedBy: o.recordedBy,
          rr: o.rr ?? null,
          hr: o.hr ?? null,
          sbp: o.sbp ?? null,
          dbp: o.dbp ?? null,
          tempC: o.tempC ?? null,
          spo2: o.spo2 ?? null,
          avpu: o.avpu ?? null,
          sources: o.sources ?? {},
          deviceMewsTotal: o.mewsTotal ?? null,
          deviceMewsLevel: o.mewsLevel ?? null,
          mewsTotal: mews.total,
          mewsLevel: mews.level,
          mewsComplete: mews.complete,
          supersedesId: o.supersedesId ?? null,
          note: o.note ?? null,
          patientScanned: o.patientScanned ?? false,
          // Keep only instruments registered to this facility.
          equipment: Object.fromEntries(Object.entries(o.equipment ?? {}).filter(([, id]) => equipmentIds.has(id))),
          // Link to the visit only if it is this patient's visit in this facility.
          visitId: o.visitId && visitPatient.get(o.visitId) === o.patientId ? o.visitId : null,
          deviceId: ctx.deviceId,
        });
        accepted.push(o.id);
      }
      if (toCreate.length) await tx.observation.createMany({ data: toCreate, skipDuplicates: true });
    }

    // ---- Escalations (append-only) -----------------------------------------
    if (body.escalations.length) {
      const known = new Set((await tx.escalation.findMany({ where: { id: { in: body.escalations.map((e) => e.id) }, facilityId: ctx.facilityId }, select: { id: true } })).map((e) => e.id));
      const observations = new Map(
        (
          await tx.observation.findMany({
            where: { facilityId: ctx.facilityId, id: { in: [...new Set(body.escalations.map((e) => e.observationId))] } },
            select: { id: true, patientId: true },
          })
        ).map((o) => [o.id, o]),
      );
      const toCreate = [];
      for (const e of body.escalations) {
        if (known.has(e.id)) {
          accepted.push(e.id);
          continue;
        }
        const obs = observations.get(e.observationId);
        if (!obs || obs.patientId !== e.patientId) {
          reject(rejected, e.id, "unknown_observation");
          continue;
        }
        if (!staffIds.has(e.by)) {
          reject(rejected, e.id, "unknown_staff");
          continue;
        }
        toCreate.push({ id: e.id, facilityId: ctx.facilityId, observationId: e.observationId, patientId: e.patientId, action: e.action, at: d(e.at), by: e.by, note: e.note ?? null, deviceId: ctx.deviceId });
        accepted.push(e.id);
      }
      if (toCreate.length) await tx.escalation.createMany({ data: toCreate, skipDuplicates: true });
    }

    // ---- Prescriptions (last-write-wins) -------------------------------------
    // Before movements, which may point at them. Only doctors prescribe or cancel.
    if (body.prescriptions.length) {
      const existing = new Map(
        (await tx.prescription.findMany({ where: { id: { in: body.prescriptions.map((p) => p.id) } }, select: { id: true, facilityId: true, patientId: true, updatedAt: true } })).map((p) => [p.id, p]),
      );
      const patientsHere = new Set((await tx.patient.findMany({ where: { facilityId: ctx.facilityId, id: { in: [...new Set(body.prescriptions.map((p) => p.patientId))] } }, select: { id: true } })).map((p) => p.id));
      const itemIds = [...new Set(body.prescriptions.map((p) => p.itemId).filter((x): x is string => !!x))];
      const itemsHere = new Set(itemIds.length ? (await tx.item.findMany({ where: { facilityId: ctx.facilityId, id: { in: itemIds } }, select: { id: true } })).map((i) => i.id) : []);
      const visitIds = [...new Set(body.prescriptions.map((p) => p.visitId).filter((x): x is string => !!x))];
      const visitPatient = new Map(
        visitIds.length ? (await tx.visit.findMany({ where: { facilityId: ctx.facilityId, id: { in: visitIds } }, select: { id: true, patientId: true } })).map((v) => [v.id, v.patientId]) : [],
      );
      const prescribers = new Set(["doctor", "supervisor"]);
      for (const p of body.prescriptions) {
        const ex = existing.get(p.id);
        if (ex && (ex.facilityId !== ctx.facilityId || ex.patientId !== p.patientId)) {
          reject(rejected, p.id, "other_facility");
          continue;
        }
        if (!patientsHere.has(p.patientId)) {
          reject(rejected, p.id, "unknown_patient");
          continue;
        }
        if (!staffIds.has(p.createdBy) || !staffIds.has(p.updatedBy)) {
          reject(rejected, p.id, "unknown_staff");
          continue;
        }
        if (!prescribers.has(staffRole.get(p.updatedBy) ?? "") || (!ex && !prescribers.has(staffRole.get(p.createdBy) ?? ""))) {
          reject(rejected, p.id, "not_allowed");
          continue;
        }
        if (p.itemId && !itemsHere.has(p.itemId)) {
          reject(rejected, p.id, "unknown_item");
          continue;
        }
        const data = {
          visitId: p.visitId && visitPatient.get(p.visitId) === p.patientId ? p.visitId : null,
          itemId: p.itemId ?? null,
          drug: p.drug.trim(),
          dose: p.dose.trim(),
          route: p.route,
          frequency: p.frequency,
          durationDays: p.durationDays ?? null,
          quantity: p.quantity,
          instructions: p.instructions?.trim() || null,
          allergyOverride: p.allergyOverride?.trim() || null,
          cancelledAt: dn(p.cancelledAt),
          cancelReason: p.cancelReason?.trim() || null,
          updatedAt: clampFuture(p.updatedAt, now),
          updatedBy: p.updatedBy,
          deviceId: ctx.deviceId,
        };
        if (!ex) await tx.prescription.create({ data: { id: p.id, facilityId: ctx.facilityId, patientId: p.patientId, createdAt: d(p.createdAt), createdBy: p.createdBy, ...data } });
        else if (incomingWins(ex.updatedAt, data.updatedAt)) await tx.prescription.update({ where: { id: p.id }, data });
        else await tx.prescription.update({ where: { id: p.id }, data: { updatedAt: ex.updatedAt } }); // re-send newer copy
        accepted.push(p.id);
      }
    }

    // ---- Stock movements (append-only) -------------------------------------
    if (body.movements.length) {
      const known = new Set((await tx.stockMovement.findMany({ where: { id: { in: body.movements.map((m) => m.id) }, facilityId: ctx.facilityId }, select: { id: true } })).map((m) => m.id));
      const items = new Set(
        (await tx.item.findMany({ where: { facilityId: ctx.facilityId, id: { in: [...new Set(body.movements.map((m) => m.itemId))] } }, select: { id: true } })).map((i) => i.id),
      );
      // A dispense may point at a prescription of the same patient and item.
      const rxIds = [...new Set(body.movements.map((m) => m.prescriptionId).filter((x): x is string => !!x))];
      const rxById = new Map(
        rxIds.length ? (await tx.prescription.findMany({ where: { facilityId: ctx.facilityId, id: { in: rxIds } }, select: { id: true, patientId: true, itemId: true } })).map((r) => [r.id, r]) : [],
      );
      const toCreate = [];
      for (const m of body.movements) {
        if (known.has(m.id)) {
          accepted.push(m.id);
          continue;
        }
        if (!items.has(m.itemId)) {
          reject(rejected, m.id, "unknown_item");
          continue;
        }
        if (!staffIds.has(m.by)) {
          reject(rejected, m.id, "unknown_staff");
          continue;
        }
        toCreate.push({
          id: m.id,
          facilityId: ctx.facilityId,
          itemId: m.itemId,
          type: m.type,
          quantity: m.quantity,
          lot: m.lot ?? null,
          expiryDate: m.expiryDate ?? null,
          location: m.location ?? null,
          patientId: m.patientId ?? null,
          prescriptionId:
            m.prescriptionId && m.type === "dispense" && rxById.get(m.prescriptionId)?.patientId === m.patientId && rxById.get(m.prescriptionId)?.itemId === m.itemId ? m.prescriptionId : null,
          at: d(m.at),
          by: m.by,
          note: m.note ?? null,
          deviceId: ctx.deviceId,
        });
        accepted.push(m.id);
      }
      if (toCreate.length) await tx.stockMovement.createMany({ data: toCreate, skipDuplicates: true });
    }

    // ---- Insurance coverage (last-write-wins) --------------------------------
    // Front desk, cash desk and supervisors record a patient's insurance.
    const coveragePatient = new Map<string, string>();
    if (body.coverages.length) {
      const COVER = new Set(["reception", "cashier", "supervisor"]);
      const patientsHere = new Set((await tx.patient.findMany({ where: { facilityId: ctx.facilityId, id: { in: [...new Set(body.coverages.map((c) => c.patientId))] } }, select: { id: true } })).map((p) => p.id));
      const insurersHere = new Set((await tx.insurer.findMany({ where: { facilityId: ctx.facilityId, id: { in: [...new Set(body.coverages.map((c) => c.insurerId))] } }, select: { id: true } })).map((i) => i.id));
      const existing = new Map((await tx.coverage.findMany({ where: { id: { in: body.coverages.map((c) => c.id) } }, select: { id: true, facilityId: true, patientId: true, updatedAt: true } })).map((c) => [c.id, c]));
      for (const c of body.coverages) {
        const ex = existing.get(c.id);
        if (ex && (ex.facilityId !== ctx.facilityId || ex.patientId !== c.patientId)) {
          reject(rejected, c.id, "other_facility");
          continue;
        }
        if (!patientsHere.has(c.patientId)) {
          reject(rejected, c.id, "unknown_patient");
          continue;
        }
        if (!insurersHere.has(c.insurerId)) {
          reject(rejected, c.id, "invalid");
          continue;
        }
        if (!staffIds.has(c.createdBy) || !staffIds.has(c.updatedBy)) {
          reject(rejected, c.id, "unknown_staff");
          continue;
        }
        if (!COVER.has(staffRole.get(c.updatedBy) ?? "")) {
          reject(rejected, c.id, "not_allowed");
          continue;
        }
        const data = {
          insurerId: c.insurerId, memberNumber: c.memberNumber.trim(), holderName: c.holderName?.trim() || null, relation: c.relation,
          coveragePercent: c.coveragePercent ?? null, validUntil: c.validUntil ?? null, active: c.active,
          updatedAt: clampFuture(c.updatedAt, now), updatedBy: c.updatedBy, deviceId: ctx.deviceId,
        };
        if (!ex) await tx.coverage.create({ data: { id: c.id, facilityId: ctx.facilityId, patientId: c.patientId, createdAt: d(c.createdAt), createdBy: c.createdBy, ...data } });
        else if (incomingWins(ex.updatedAt, data.updatedAt)) await tx.coverage.update({ where: { id: c.id }, data });
        else await tx.coverage.update({ where: { id: c.id }, data: { updatedAt: ex.updatedAt } }); // re-send newer copy
        coveragePatient.set(c.id, c.patientId);
        accepted.push(c.id);
      }
    }

    // ---- Billing (append-only) -----------------------------------------------
    // A bill never blocks care: these records only describe money.
    if (body.charges.length || body.payments.length) {
      const patientIds = [...new Set([...body.charges, ...body.payments].map((r) => r.patientId))];
      const patientsHere = new Set((await tx.patient.findMany({ where: { facilityId: ctx.facilityId, id: { in: patientIds } }, select: { id: true } })).map((p) => p.id));
      const visitIds = [...new Set([...body.charges, ...body.payments].map((r) => r.visitId).filter((x): x is string => !!x))];
      const visitPatient = new Map(
        visitIds.length ? (await tx.visit.findMany({ where: { facilityId: ctx.facilityId, id: { in: visitIds } }, select: { id: true, patientId: true } })).map((v) => [v.id, v.patientId]) : [],
      );
      const priceIds = [...new Set(body.charges.map((c) => c.priceId).filter((x): x is string => !!x))];
      const pricesHere = new Set(priceIds.length ? (await tx.servicePrice.findMany({ where: { facilityId: ctx.facilityId, id: { in: priceIds } }, select: { id: true } })).map((x) => x.id) : []);
      const itemIds = [...new Set(body.charges.map((c) => c.itemId).filter((x): x is string => !!x))];
      const itemsHere = new Set(itemIds.length ? (await tx.item.findMany({ where: { facilityId: ctx.facilityId, id: { in: itemIds } }, select: { id: true } })).map((x) => x.id) : []);
      const linkVisit = (r: { visitId?: string | null; patientId: string }) => (r.visitId && visitPatient.get(r.visitId) === r.patientId ? r.visitId : null);
      const coverageIds = [...new Set(body.charges.map((c) => c.coverageId).filter((x): x is string => !!x))].filter((id) => !coveragePatient.has(id));
      if (coverageIds.length) for (const c of await tx.coverage.findMany({ where: { facilityId: ctx.facilityId, id: { in: coverageIds } }, select: { id: true, patientId: true } })) coveragePatient.set(c.id, c.patientId);

      // Charges: originals before the lines that cancel them.
      const charges = [...body.charges].sort((a, b) => Number(!!a.voidsId) - Number(!!b.voidsId));
      const knownCharges = new Map(
        (await tx.charge.findMany({ where: { facilityId: ctx.facilityId, OR: [{ id: { in: charges.map((c) => c.id) } }, { id: { in: charges.map((c) => c.voidsId).filter((x): x is string => !!x) } }] }, select: { id: true, patientId: true, amount: true, quantity: true, voidsId: true, coverageId: true, insurerShare: true } })).map((c) => [c.id, c]),
      );
      const voidedCharges = new Set(
        (await tx.charge.findMany({ where: { facilityId: ctx.facilityId, voidsId: { in: charges.map((c) => c.voidsId).filter((x): x is string => !!x) } }, select: { voidsId: true } })).map((c) => c.voidsId!),
      );
      const chargesHere = new Set((await tx.charge.findMany({ where: { id: { in: charges.map((c) => c.id) } }, select: { id: true } })).map((c) => c.id));
      for (const c of charges) {
        if (chargesHere.has(c.id)) {
          accepted.push(c.id);
          continue;
        }
        if (!patientsHere.has(c.patientId)) {
          reject(rejected, c.id, "unknown_patient");
          continue;
        }
        if (!staffIds.has(c.createdBy)) {
          reject(rejected, c.id, "unknown_staff");
          continue;
        }
        if (c.priceId && !pricesHere.has(c.priceId)) {
          reject(rejected, c.id, "unknown_price");
          continue;
        }
        if (c.voidsId) {
          const original = knownCharges.get(c.voidsId);
          if (!original) {
            reject(rejected, c.id, "unknown_charge"); // may still be on its way
            continue;
          }
          if (original.voidsId || original.patientId !== c.patientId || voidedCharges.has(c.voidsId) || c.amount !== -original.amount || !c.reason?.trim()) {
            reject(rejected, c.id, "bad_void");
            continue;
          }
        } else if (c.quantity <= 0 || c.amount !== c.quantity * c.unitPrice) {
          reject(rejected, c.id, "invalid");
          continue;
        }
        // Insurance: kept only when the coverage is this patient's and the share fits the amount.
        // A cancellation takes back exactly the share of the line it cancels.
        let coverageId: string | null = null;
        let insurerShare: number | null = null;
        if (c.voidsId) {
          const original = knownCharges.get(c.voidsId)!;
          coverageId = original.coverageId ?? null;
          insurerShare = original.insurerShare != null ? -original.insurerShare : null;
        } else if (c.coverageId && coveragePatient.get(c.coverageId) === c.patientId && c.insurerShare != null && c.insurerShare >= 0 && c.insurerShare <= c.amount) {
          coverageId = c.coverageId;
          insurerShare = c.insurerShare;
        }
        const row = {
          coverageId, insurerShare,
          id: c.id, facilityId: ctx.facilityId, patientId: c.patientId, visitId: linkVisit(c), priceId: c.priceId ?? null,
          itemId: c.itemId && itemsHere.has(c.itemId) ? c.itemId : null, code: c.code, description: c.description,
          quantity: c.quantity, unitPrice: c.unitPrice, amount: c.amount, source: c.source, voidsId: c.voidsId ?? null,
          reason: c.reason?.trim() || null, createdAt: clampFuture(c.createdAt, now), createdBy: c.createdBy, deviceId: ctx.deviceId,
        };
        await tx.charge.create({ data: row });
        knownCharges.set(c.id, { id: c.id, patientId: c.patientId, amount: c.amount, quantity: c.quantity, voidsId: c.voidsId ?? null, coverageId, insurerShare });
        if (c.voidsId) voidedCharges.add(c.voidsId);
        accepted.push(c.id);
      }

      // Payments: originals before the records that cancel them.
      const payments = [...body.payments].sort((a, b) => Number(!!a.voidsId) - Number(!!b.voidsId));
      const knownPayments = new Map(
        (await tx.payment.findMany({ where: { facilityId: ctx.facilityId, OR: [{ id: { in: payments.map((p) => p.id) } }, { id: { in: payments.map((p) => p.voidsId).filter((x): x is string => !!x) } }] }, select: { id: true, patientId: true, amount: true, method: true, voidsId: true } })).map((p) => [p.id, p]),
      );
      const voidedPayments = new Set(
        (await tx.payment.findMany({ where: { facilityId: ctx.facilityId, voidsId: { in: payments.map((p) => p.voidsId).filter((x): x is string => !!x) } }, select: { voidsId: true } })).map((p) => p.voidsId!),
      );
      const alreadyHere = new Set((await tx.payment.findMany({ where: { id: { in: payments.map((p) => p.id) } }, select: { id: true } })).map((p) => p.id));
      for (const p of payments) {
        if (alreadyHere.has(p.id)) {
          accepted.push(p.id);
          continue;
        }
        if (!patientsHere.has(p.patientId)) {
          reject(rejected, p.id, "unknown_patient");
          continue;
        }
        if (!staffIds.has(p.createdBy)) {
          reject(rejected, p.id, "unknown_staff");
          continue;
        }
        if (p.voidsId) {
          const original = knownPayments.get(p.voidsId);
          if (!original) {
            reject(rejected, p.id, "unknown_payment");
            continue;
          }
          if (original.voidsId || original.patientId !== p.patientId || voidedPayments.has(p.voidsId) || p.amount !== -original.amount || p.method !== original.method || !p.reason?.trim()) {
            reject(rejected, p.id, "bad_void");
            continue;
          }
        } else if (p.amount <= 0 || (p.method === "waiver" && !p.reason?.trim()) || (NEEDS_REFERENCE.has(p.method) && !p.reference?.trim())) {
          reject(rejected, p.id, "invalid");
          continue;
        }
        await tx.payment.create({
          data: {
            id: p.id, facilityId: ctx.facilityId, patientId: p.patientId, visitId: linkVisit(p), amount: p.amount, method: p.method,
            reference: p.reference?.trim() || null, receiptNo: p.receiptNo, voidsId: p.voidsId ?? null, reason: p.reason?.trim() || null,
            createdAt: clampFuture(p.createdAt, now), createdBy: p.createdBy, deviceId: ctx.deviceId,
          },
        });
        knownPayments.set(p.id, { id: p.id, patientId: p.patientId, amount: p.amount, method: p.method, voidsId: p.voidsId ?? null });
        if (p.voidsId) voidedPayments.add(p.voidsId);
        accepted.push(p.id);
      }
    }

    // ---- Consultation (append-only) -----------------------------------------
    // Consultation notes and diagnoses are a doctor's act: the server refuses them from other roles.
    if (body.notes.length || body.diagnoses.length || body.allergies.length) {
      const all = [...body.notes, ...body.diagnoses, ...body.allergies];
      const patientsHere = new Set((await tx.patient.findMany({ where: { facilityId: ctx.facilityId, id: { in: [...new Set(all.map((r) => r.patientId))] } }, select: { id: true } })).map((p) => p.id));
      const visitIds = [...new Set([...body.notes, ...body.diagnoses].map((r) => r.visitId).filter((x): x is string => !!x))];
      const visitPatient = new Map(
        visitIds.length ? (await tx.visit.findMany({ where: { facilityId: ctx.facilityId, id: { in: visitIds } }, select: { id: true, patientId: true } })).map((v) => [v.id, v.patientId]) : [],
      );
      const linkVisit = (r: { visitId?: string | null; patientId: string }) => (r.visitId && visitPatient.get(r.visitId) === r.patientId ? r.visitId : null);
      const DOCTOR = new Set(["doctor", "supervisor"]);
      const CLINICAL = new Set(["doctor", "supervisor", "nurse"]);
      const check = (r: { patientId: string; createdBy: string }, allowed: Set<string>): string | null => {
        if (!patientsHere.has(r.patientId)) return "unknown_patient";
        if (!staffIds.has(r.createdBy)) return "unknown_staff";
        if (!allowed.has(staffRole.get(r.createdBy) ?? "")) return "not_allowed";
        return null;
      };
      // A correction must point at a record of the same patient, in this facility.
      const samePatient = async (table: "clinicalNote" | "diagnosis" | "allergy", id: string | null | undefined, patientId: string) => {
        if (!id) return true;
        const row = await (tx[table] as unknown as { findFirst: (a: object) => Promise<{ patientId: string } | null> }).findFirst({ where: { id, facilityId: ctx.facilityId }, select: { patientId: true } });
        return row ? row.patientId === patientId : null; // null: not here yet
      };

      const noteIds = new Set((await tx.clinicalNote.findMany({ where: { id: { in: body.notes.map((n) => n.id) } }, select: { id: true } })).map((n) => n.id));
      for (const n of [...body.notes].sort((a, b) => Number(!!a.supersedesId) - Number(!!b.supersedesId))) {
        if (noteIds.has(n.id)) {
          accepted.push(n.id);
          continue;
        }
        const problem = check(n, n.kind === "nursing" ? CLINICAL : DOCTOR);
        if (problem) {
          reject(rejected, n.id, problem as RejectReason);
          continue;
        }
        const ok = await samePatient("clinicalNote", n.supersedesId, n.patientId);
        if (ok === null) {
          reject(rejected, n.id, "unknown_observation");
          continue;
        }
        if (!ok) {
          reject(rejected, n.id, "invalid");
          continue;
        }
        await tx.clinicalNote.create({
          data: {
            id: n.id, facilityId: ctx.facilityId, patientId: n.patientId, visitId: linkVisit(n), kind: n.kind,
            history: n.history?.trim() || null, exam: n.exam?.trim() || null, assessment: n.assessment?.trim() || null, plan: n.plan?.trim() || null,
            supersedesId: n.supersedesId ?? null, createdAt: clampFuture(n.createdAt, now), createdBy: n.createdBy, deviceId: ctx.deviceId,
          },
        });
        noteIds.add(n.id);
        accepted.push(n.id);
      }

      const dxIds = new Set((await tx.diagnosis.findMany({ where: { id: { in: body.diagnoses.map((d) => d.id) } }, select: { id: true } })).map((d) => d.id));
      for (const d of [...body.diagnoses].sort((a, b) => Number(!!a.supersedesId) - Number(!!b.supersedesId))) {
        if (dxIds.has(d.id)) {
          accepted.push(d.id);
          continue;
        }
        const problem = check(d, DOCTOR);
        if (problem) {
          reject(rejected, d.id, problem as RejectReason);
          continue;
        }
        const ok = await samePatient("diagnosis", d.supersedesId, d.patientId);
        if (ok === null) {
          reject(rejected, d.id, "unknown_observation");
          continue;
        }
        if (!ok || (d.removed && !d.supersedesId) || (d.supersedesId && (await tx.diagnosis.count({ where: { supersedesId: d.supersedesId } })) > 0)) {
          reject(rejected, d.id, "invalid"); // wrong patient, or already removed/replaced (e.g. by another tablet)
          continue;
        }
        await tx.diagnosis.create({
          data: {
            id: d.id, facilityId: ctx.facilityId, patientId: d.patientId, visitId: linkVisit(d), code: d.code?.toUpperCase() ?? null, label: d.label.trim(),
            primary: d.primary, certainty: d.certainty, chronic: d.chronic, removed: d.removed, supersedesId: d.supersedesId ?? null,
            createdAt: clampFuture(d.createdAt, now), createdBy: d.createdBy, deviceId: ctx.deviceId,
          },
        });
        dxIds.add(d.id);
        accepted.push(d.id);
      }

      const allergyIds = new Set((await tx.allergy.findMany({ where: { id: { in: body.allergies.map((a) => a.id) } }, select: { id: true } })).map((a) => a.id));
      for (const a of [...body.allergies].sort((x, y) => Number(!!x.supersedesId) - Number(!!y.supersedesId))) {
        if (allergyIds.has(a.id)) {
          accepted.push(a.id);
          continue;
        }
        // Any clinician (and the pharmacy) may record an allergy: missing one is the danger.
        const problem = check(a, new Set([...CLINICAL, "pharmacy", "focal"]));
        if (problem) {
          reject(rejected, a.id, problem as RejectReason);
          continue;
        }
        const ok = await samePatient("allergy", a.supersedesId, a.patientId);
        if (ok === null) {
          reject(rejected, a.id, "unknown_observation");
          continue;
        }
        if (!ok || (a.removed && !a.supersedesId) || (a.supersedesId && (await tx.allergy.count({ where: { supersedesId: a.supersedesId } })) > 0)) {
          reject(rejected, a.id, "invalid");
          continue;
        }
        await tx.allergy.create({
          data: {
            id: a.id, facilityId: ctx.facilityId, patientId: a.patientId, substance: a.substance.trim(), reaction: a.reaction?.trim() || null,
            severity: a.severity, removed: a.removed, supersedesId: a.supersedesId ?? null, createdAt: clampFuture(a.createdAt, now), createdBy: a.createdBy, deviceId: ctx.deviceId,
          },
        });
        allergyIds.add(a.id);
        accepted.push(a.id);
      }
    }

    // ---- Surveillance case events (append-only) ------------------------------
    if (body.surveillance.length) {
      const evs = body.surveillance;
      const patientsHere = new Set((await tx.patient.findMany({ where: { facilityId: ctx.facilityId, id: { in: [...new Set(evs.map((e) => e.patientId))] } }, select: { id: true } })).map((p) => p.id));
      const known = new Set((await tx.surveillanceEvent.findMany({ where: { id: { in: evs.map((e) => e.id) } }, select: { id: true } })).map((e) => e.id));
      // caseId → patient, from the server and from "opened" events earlier in this batch.
      const casePatient = new Map(
        (await tx.surveillanceEvent.findMany({ where: { facilityId: ctx.facilityId, kind: "opened", caseId: { in: [...new Set(evs.map((e) => e.caseId))] } }, select: { caseId: true, patientId: true } })).map((e) => [e.caseId, e.patientId]),
      );
      const visitIds = [...new Set(evs.map((e) => e.visitId).filter((x): x is string => !!x))];
      const visitPatient = new Map(visitIds.length ? (await tx.visit.findMany({ where: { facilityId: ctx.facilityId, id: { in: visitIds } }, select: { id: true, patientId: true } })).map((v) => [v.id, v.patientId]) : []);
      // Opening and declaring a case: any clinician or the focal point. Reporting to MSPP and closing: doctors and the focal point.
      const OPEN = new Set(["doctor", "supervisor", "nurse", "focal"]);
      const REPORT = new Set(["doctor", "supervisor", "focal"]);
      for (const e of [...evs].sort((a, b) => Number(a.kind !== "opened") - Number(b.kind !== "opened"))) {
        if (known.has(e.id)) {
          accepted.push(e.id);
          continue;
        }
        if (!patientsHere.has(e.patientId)) {
          reject(rejected, e.id, "unknown_patient");
          continue;
        }
        if (!staffIds.has(e.createdBy)) {
          reject(rejected, e.id, "unknown_staff");
          continue;
        }
        const role = staffRole.get(e.createdBy) ?? "";
        if (!(e.kind === "mspp_notified" || e.kind === "closed" ? REPORT : OPEN).has(role)) {
          reject(rejected, e.id, "not_allowed");
          continue;
        }
        if (e.kind === "opened") {
          if (!e.trigger?.trim() || casePatient.has(e.caseId)) {
            reject(rejected, e.id, "invalid"); // no trigger, or a second opening of the same case
            continue;
          }
        } else {
          const owner = casePatient.get(e.caseId);
          if (owner === undefined) {
            reject(rejected, e.id, "unknown_observation"); // its case has not arrived yet
            continue;
          }
          if (owner !== e.patientId) {
            reject(rejected, e.id, "invalid");
            continue;
          }
        }
        await tx.surveillanceEvent.create({
          data: {
            id: e.id, facilityId: ctx.facilityId, caseId: e.caseId, patientId: e.patientId,
            visitId: e.visitId && visitPatient.get(e.visitId) === e.patientId ? e.visitId : null,
            kind: e.kind, trigger: e.kind === "opened" ? normalizeTrigger(e.trigger!) : null,
            label: e.label?.trim() || null, diagnosisId: e.diagnosisId ?? null, outcome: e.kind === "closed" ? (e.outcome ?? "other") : null,
            note: e.note?.trim() || null, createdAt: clampFuture(e.createdAt, now), createdBy: e.createdBy, deviceId: ctx.deviceId,
          },
        });
        if (e.kind === "opened") casePatient.set(e.caseId, e.patientId);
        known.add(e.id);
        accepted.push(e.id);
      }
    }

    // ---- Lab orders (last-write-wins) and results (append-only) ---------------
    if (body.labOrders.length || body.labResults.length) {
      const all = [...body.labOrders, ...body.labResults];
      const patientRows = await tx.patient.findMany({ where: { facilityId: ctx.facilityId, id: { in: [...new Set(all.map((r) => r.patientId))] } }, select: { id: true, sex: true } });
      const patientSex = new Map(patientRows.map((p) => [p.id, p.sex as "F" | "M" | "U"]));
      const ORDER = new Set(["doctor", "supervisor", "nurse"]);
      const WORK = new Set(["doctor", "supervisor", "nurse", "lab"]);

      const existing = new Map(
        (await tx.labOrder.findMany({ where: { id: { in: [...new Set([...body.labOrders.map((o) => o.id), ...body.labResults.map((r) => r.orderId)])] } }, select: { id: true, facilityId: true, patientId: true, testCode: true, updatedAt: true } })).map((o) => [o.id, o]),
      );
      const visitIds = [...new Set(body.labOrders.map((o) => o.visitId).filter((x): x is string => !!x))];
      const visitPatient = new Map(visitIds.length ? (await tx.visit.findMany({ where: { facilityId: ctx.facilityId, id: { in: visitIds } }, select: { id: true, patientId: true } })).map((v) => [v.id, v.patientId]) : []);
      for (const o of body.labOrders) {
        const ex = existing.get(o.id);
        if (ex && (ex.facilityId !== ctx.facilityId || ex.patientId !== o.patientId)) {
          reject(rejected, o.id, "other_facility");
          continue;
        }
        if (!patientSex.has(o.patientId)) {
          reject(rejected, o.id, "unknown_patient");
          continue;
        }
        if (!staffIds.has(o.createdBy) || !staffIds.has(o.updatedBy)) {
          reject(rejected, o.id, "unknown_staff");
          continue;
        }
        // Doctors and nurses order; the lab also updates (sample taken, cancelled).
        if (!WORK.has(staffRole.get(o.updatedBy) ?? "") || (!ex && !ORDER.has(staffRole.get(o.createdBy) ?? ""))) {
          reject(rejected, o.id, "not_allowed");
          continue;
        }
        const data = {
          visitId: o.visitId && visitPatient.get(o.visitId) === o.patientId ? o.visitId : null,
          label: o.label.trim(), urgent: o.urgent, note: o.note?.trim() || null, chargeId: o.chargeId ?? null,
          collectedAt: dn(o.collectedAt), collectedBy: o.collectedAt ? (o.collectedBy ?? null) : null,
          cancelledAt: dn(o.cancelledAt), cancelReason: o.cancelReason?.trim() || null,
          updatedAt: clampFuture(o.updatedAt, now), updatedBy: o.updatedBy, deviceId: ctx.deviceId,
        };
        if (!ex) {
          await tx.labOrder.create({ data: { id: o.id, facilityId: ctx.facilityId, patientId: o.patientId, testCode: o.testCode.trim().toUpperCase(), createdAt: d(o.createdAt), createdBy: o.createdBy, ...data } });
          existing.set(o.id, { id: o.id, facilityId: ctx.facilityId, patientId: o.patientId, testCode: o.testCode.trim().toUpperCase(), updatedAt: data.updatedAt });
        } else if (incomingWins(ex.updatedAt, data.updatedAt)) await tx.labOrder.update({ where: { id: o.id }, data });
        else await tx.labOrder.update({ where: { id: o.id }, data: { updatedAt: ex.updatedAt } }); // re-send newer copy
        accepted.push(o.id);
      }

      const known = new Set((await tx.labResult.findMany({ where: { id: { in: body.labResults.map((r) => r.id) } }, select: { id: true } })).map((r) => r.id));
      const resultOrder = async (id: string) => (await tx.labResult.findFirst({ where: { id, facilityId: ctx.facilityId }, select: { orderId: true } }))?.orderId ?? null;
      for (const r of [...body.labResults].sort((a, b) => Number(!!a.supersedesId) - Number(!!b.supersedesId))) {
        if (known.has(r.id)) {
          accepted.push(r.id);
          continue;
        }
        if (!patientSex.has(r.patientId)) {
          reject(rejected, r.id, "unknown_patient");
          continue;
        }
        if (!staffIds.has(r.createdBy)) {
          reject(rejected, r.id, "unknown_staff");
          continue;
        }
        if (!WORK.has(staffRole.get(r.createdBy) ?? "")) {
          reject(rejected, r.id, "not_allowed");
          continue;
        }
        const order = existing.get(r.orderId);
        if (!order || order.facilityId !== ctx.facilityId) {
          reject(rejected, r.id, "unknown_observation"); // its order has not arrived yet
          continue;
        }
        if (order.patientId !== r.patientId) {
          reject(rejected, r.id, "invalid");
          continue;
        }
        if (r.supersedesId) {
          const target = await resultOrder(r.supersedesId);
          if (target === null) {
            reject(rejected, r.id, "unknown_observation");
            continue;
          }
          if (target !== r.orderId || (await tx.labResult.count({ where: { supersedesId: r.supersedesId } })) > 0) {
            reject(rejected, r.id, "invalid"); // another order's result, or already corrected
            continue;
          }
        }
        // The flag is worked out here from the catalog, not taken from the tablet.
        const test = labTest(order.testCode);
        await tx.labResult.create({
          data: {
            id: r.id, facilityId: ctx.facilityId, orderId: r.orderId, patientId: r.patientId, value: r.value.trim(),
            unit: test?.kind === "numeric" ? test.unit : r.unit?.trim() || null, flag: labFlag(order.testCode, r.value.trim(), patientSex.get(r.patientId)),
            note: r.note?.trim() || null, supersedesId: r.supersedesId ?? null, createdAt: clampFuture(r.createdAt, now), createdBy: r.createdBy, deviceId: ctx.deviceId,
          },
        });
        known.add(r.id);
        accepted.push(r.id);
      }
    }

    // ---- Admissions (last-write-wins) and medication chart (append-only) -----
    if (body.admissions.length || body.medAdmins.length) {
      const pids = [...new Set([...body.admissions, ...body.medAdmins].map((r) => r.patientId))];
      const patientsHere = new Set((await tx.patient.findMany({ where: { facilityId: ctx.facilityId, id: { in: pids } }, select: { id: true } })).map((p) => p.id));
      const DOCTOR = new Set(["doctor", "supervisor"]);
      const WARD = new Set(["doctor", "supervisor", "nurse"]);
      const existing = new Map((await tx.admission.findMany({ where: { id: { in: body.admissions.map((a) => a.id) } }, select: { id: true, facilityId: true, patientId: true, status: true, updatedAt: true } })).map((a) => [a.id, a]));
      for (const a of body.admissions) {
        const ex = existing.get(a.id);
        if (ex && (ex.facilityId !== ctx.facilityId || ex.patientId !== a.patientId)) {
          reject(rejected, a.id, "other_facility");
          continue;
        }
        if (!patientsHere.has(a.patientId)) {
          reject(rejected, a.id, "unknown_patient");
          continue;
        }
        if (!staffIds.has(a.admittedBy) || !staffIds.has(a.updatedBy)) {
          reject(rejected, a.id, "unknown_staff");
          continue;
        }
        const by = staffRole.get(a.updatedBy) ?? "";
        // Doctors admit and discharge; nurses may move a patient to another bed or record a counter-referral.
        const statusChange = ex ? ex.status !== a.status : a.status !== "admitted";
        if (!WARD.has(by) || (!ex && !DOCTOR.has(staffRole.get(a.admittedBy) ?? "")) || (statusChange && !DOCTOR.has(by))) {
          reject(rejected, a.id, "not_allowed");
          continue;
        }
        const data = {
          visitId: a.visitId ?? null, ward: a.ward.trim(), bed: a.bed?.trim() || null, reason: a.reason.trim(), attendingId: a.attendingId ?? null, status: a.status,
          condition: a.condition ?? null, dischargeDiagnosis: a.dischargeDiagnosis?.trim() || null, summary: a.summary?.trim() || null,
          dischargeMeds: a.dischargeMeds?.trim() || null, instructions: a.instructions?.trim() || null, followUpAt: dn(a.followUpAt),
          followUpNote: a.followUpNote?.trim() || null, followUpVisitId: a.followUpVisitId ?? null, dischargedAt: dn(a.dischargedAt), dischargedBy: a.dischargedBy ?? null,
          referTo: a.referTo?.trim() || null, referReason: a.referReason?.trim() || null, referUrgency: a.referUrgency ?? null,
          counterReferral: a.counterReferral?.trim() || null, counterReferralAt: dn(a.counterReferralAt),
          updatedAt: clampFuture(a.updatedAt, now), updatedBy: a.updatedBy, deviceId: ctx.deviceId,
        };
        if (!ex) await tx.admission.create({ data: { id: a.id, facilityId: ctx.facilityId, patientId: a.patientId, admittedAt: d(a.admittedAt), admittedBy: a.admittedBy, ...data } });
        else if (incomingWins(ex.updatedAt, data.updatedAt)) await tx.admission.update({ where: { id: a.id }, data });
        else await tx.admission.update({ where: { id: a.id }, data: { updatedAt: ex.updatedAt } }); // re-send newer copy
        accepted.push(a.id);
      }

      const known = new Set((await tx.medAdministration.findMany({ where: { id: { in: body.medAdmins.map((m) => m.id) } }, select: { id: true } })).map((m) => m.id));
      const rxPatient = new Map(
        (await tx.prescription.findMany({ where: { facilityId: ctx.facilityId, id: { in: [...new Set(body.medAdmins.map((m) => m.prescriptionId))] } }, select: { id: true, patientId: true } })).map((r) => [r.id, r.patientId]),
      );
      for (const m of body.medAdmins) {
        if (known.has(m.id)) {
          accepted.push(m.id);
          continue;
        }
        if (!patientsHere.has(m.patientId)) {
          reject(rejected, m.id, "unknown_patient");
          continue;
        }
        if (!staffIds.has(m.createdBy)) {
          reject(rejected, m.id, "unknown_staff");
          continue;
        }
        if (!WARD.has(staffRole.get(m.createdBy) ?? "")) {
          reject(rejected, m.id, "not_allowed");
          continue;
        }
        const owner = rxPatient.get(m.prescriptionId);
        if (owner === undefined) {
          reject(rejected, m.id, "unknown_observation"); // its prescription has not arrived yet
          continue;
        }
        if (owner !== m.patientId) {
          reject(rejected, m.id, "invalid");
          continue;
        }
        await tx.medAdministration.create({
          data: { id: m.id, facilityId: ctx.facilityId, prescriptionId: m.prescriptionId, patientId: m.patientId, scheduledFor: dn(m.scheduledFor), status: m.status, note: m.note?.trim() || null, createdAt: clampFuture(m.createdAt, now), createdBy: m.createdBy, deviceId: ctx.deviceId },
        });
        known.add(m.id);
        accepted.push(m.id);
      }
    }

    // ---- Deaths, legal cases (last-write-wins) and their log (append-only) ----
    if (body.deaths.length || body.legalCases.length || body.legalEvents.length) {
      const pids = [...new Set([...body.deaths, ...body.legalCases, ...body.legalEvents].map((r) => r.patientId))];
      const patientsHere = new Set((await tx.patient.findMany({ where: { facilityId: ctx.facilityId, id: { in: pids } }, select: { id: true } })).map((p) => p.id));
      const DOCTOR = new Set(["doctor", "supervisor"]);
      const CLIN = new Set(["doctor", "supervisor", "nurse"]);
      const BODY = new Set(["doctor", "supervisor", "nurse", "reception"]);
      const deathEx = new Map((await tx.death.findMany({ where: { id: { in: body.deaths.map((x) => x.id) } }, select: { id: true, facilityId: true, patientId: true, updatedAt: true } })).map((x) => [x.id, x]));
      for (const x of body.deaths) {
        const ex = deathEx.get(x.id);
        if (ex && (ex.facilityId !== ctx.facilityId || ex.patientId !== x.patientId)) {
          reject(rejected, x.id, "other_facility");
          continue;
        }
        if (!patientsHere.has(x.patientId)) {
          reject(rejected, x.id, "unknown_patient");
          continue;
        }
        if (!staffIds.has(x.confirmedBy) || !staffIds.has(x.updatedBy)) {
          reject(rejected, x.id, "unknown_staff");
          continue;
        }
        // Only a doctor confirms a death and its causes.
        if (!DOCTOR.has(staffRole.get(x.updatedBy) ?? "") || !DOCTOR.has(staffRole.get(x.confirmedBy) ?? "")) {
          reject(rejected, x.id, "not_allowed");
          continue;
        }
        const data = {
          admissionId: x.admissionId ?? null, visitId: x.visitId ?? null, diedAt: clampFuture(x.diedAt, now), place: x.place,
          causeImmediate: x.causeImmediate.trim(), causeImmediateCode: x.causeImmediateCode?.trim().toUpperCase() || null, causeDueTo: x.causeDueTo?.trim() || null,
          causeUnderlying: x.causeUnderlying?.trim() || null, causeUnderlyingCode: x.causeUnderlyingCode?.trim().toUpperCase() || null, otherConditions: x.otherConditions?.trim() || null,
          manner: x.manner, note: x.note?.trim() || null, updatedAt: clampFuture(x.updatedAt, now), updatedBy: x.updatedBy, deviceId: ctx.deviceId,
        };
        if (!ex) await tx.death.create({ data: { id: x.id, facilityId: ctx.facilityId, patientId: x.patientId, confirmedAt: d(x.confirmedAt), confirmedBy: x.confirmedBy, ...data } });
        else if (incomingWins(ex.updatedAt, data.updatedAt)) await tx.death.update({ where: { id: x.id }, data });
        else await tx.death.update({ where: { id: x.id }, data: { updatedAt: ex.updatedAt } }); // re-send newer copy
        accepted.push(x.id);
      }

      const caseEx = new Map((await tx.legalCase.findMany({ where: { id: { in: body.legalCases.map((x) => x.id) } }, select: { id: true, facilityId: true, patientId: true, updatedAt: true } })).map((x) => [x.id, x]));
      for (const c of body.legalCases) {
        const ex = caseEx.get(c.id);
        if (ex && (ex.facilityId !== ctx.facilityId || ex.patientId !== c.patientId)) {
          reject(rejected, c.id, "other_facility");
          continue;
        }
        if (!patientsHere.has(c.patientId)) {
          reject(rejected, c.id, "unknown_patient");
          continue;
        }
        if (!staffIds.has(c.openedBy) || !staffIds.has(c.updatedBy)) {
          reject(rejected, c.id, "unknown_staff");
          continue;
        }
        if (!CLIN.has(staffRole.get(c.updatedBy) ?? "") || (!ex && !CLIN.has(staffRole.get(c.openedBy) ?? ""))) {
          reject(rejected, c.id, "not_allowed");
          continue;
        }
        const data = {
          visitId: c.visitId ?? null, kind: c.type === "medico_legal" ? (c.kind ?? "other") : null, restricted: c.restricted,
          circumstances: c.circumstances?.trim() || null, injuries: c.injuries, incapacityDays: c.incapacityDays ?? null,
          authority: c.authority?.trim() || null, reference: c.reference?.trim() || null, escortName: c.escortName?.trim() || null,
          escortBadge: c.escortBadge?.trim() || null, escortPhone: c.escortPhone?.trim() || null, restrictions: [...new Set(c.restrictions)],
          closedAt: dn(c.closedAt), closedBy: c.closedAt ? (c.closedBy ?? c.updatedBy) : null, updatedAt: clampFuture(c.updatedAt, now), updatedBy: c.updatedBy, deviceId: ctx.deviceId,
        };
        if (!ex) await tx.legalCase.create({ data: { id: c.id, facilityId: ctx.facilityId, patientId: c.patientId, type: c.type, openedAt: d(c.openedAt), openedBy: c.openedBy, ...data } });
        else if (incomingWins(ex.updatedAt, data.updatedAt)) await tx.legalCase.update({ where: { id: c.id }, data });
        else await tx.legalCase.update({ where: { id: c.id }, data: { updatedAt: ex.updatedAt } });
        accepted.push(c.id);
      }

      // Each log step belongs to a death or case of the same patient; who may write it depends on the step.
      const caseIds = [...new Set(body.legalEvents.map((e) => e.caseId))];
      const owners = new Map<string, { patientId: string; manner: string | null }>([
        ...(await tx.death.findMany({ where: { facilityId: ctx.facilityId, id: { in: caseIds } }, select: { id: true, patientId: true, manner: true } })).map((x) => [x.id, { patientId: x.patientId, manner: x.manner }] as const),
        ...(await tx.legalCase.findMany({ where: { facilityId: ctx.facilityId, id: { in: caseIds } }, select: { id: true, patientId: true } })).map((x) => [x.id, { patientId: x.patientId, manner: null }] as const),
      ]);
      const knownEv = new Set((await tx.legalEvent.findMany({ where: { id: { in: body.legalEvents.map((e) => e.id) } }, select: { id: true } })).map((e) => e.id));
      const priorKinds = new Map<string, Set<string>>();
      for (const e of await tx.legalEvent.findMany({ where: { facilityId: ctx.facilityId, caseId: { in: caseIds }, kind: { in: ["authority_clearance", "body_released"] } }, select: { caseId: true, kind: true } })) {
        priorKinds.set(e.caseId, new Set([...(priorKinds.get(e.caseId) ?? []), e.kind]));
      }
      const roleFor: Record<string, Set<string>> = {
        family_notified: BODY, body_to_mortuary: BODY, body_released: BODY, escort_changed: BODY,
        authority_clearance: DOCTOR, evidence_collected: CLIN, evidence_handed: CLIN, authority_notified: CLIN, certificate_issued: CLIN, restraint_check: CLIN,
      };
      for (const e of [...body.legalEvents].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
        if (knownEv.has(e.id)) {
          accepted.push(e.id);
          continue;
        }
        if (!patientsHere.has(e.patientId)) {
          reject(rejected, e.id, "unknown_patient");
          continue;
        }
        if (!staffIds.has(e.createdBy)) {
          reject(rejected, e.id, "unknown_staff");
          continue;
        }
        if (!roleFor[e.kind]!.has(staffRole.get(e.createdBy) ?? "")) {
          reject(rejected, e.id, "not_allowed");
          continue;
        }
        const owner = owners.get(e.caseId);
        if (!owner) {
          reject(rejected, e.id, "unknown_observation"); // its death or case has not arrived yet
          continue;
        }
        const prior = priorKinds.get(e.caseId) ?? new Set<string>();
        // A body leaves once, to a named person, and after clearance when the death was not natural.
        const badRelease = e.kind === "body_released" && (!e.personName?.trim() || prior.has("body_released") || (owner.manner !== null && owner.manner !== "natural" && !prior.has("authority_clearance")));
        if (owner.patientId !== e.patientId || badRelease) {
          reject(rejected, e.id, "invalid");
          continue;
        }
        await tx.legalEvent.create({
          data: {
            id: e.id, facilityId: ctx.facilityId, caseId: e.caseId, patientId: e.patientId, kind: e.kind, item: e.item?.trim() || null, sealNumber: e.sealNumber?.trim() || null,
            personName: e.personName?.trim() || null, personRole: e.personRole?.trim() || null, personId: e.personId?.trim() || null, personPhone: e.personPhone?.trim() || null,
            reference: e.reference?.trim() || null, ok: e.ok ?? null, note: e.note?.trim() || null, createdAt: clampFuture(e.createdAt, now), createdBy: e.createdBy, deviceId: ctx.deviceId,
          },
        });
        priorKinds.set(e.caseId, new Set([...prior, e.kind]));
        knownEv.add(e.id);
        accepted.push(e.id);
      }
    }

    // ---- Cash closings (append-only) -----------------------------------------
    if (body.closings.length) {
      const known = new Set((await tx.cashClosing.findMany({ where: { id: { in: body.closings.map((c) => c.id) } }, select: { id: true } })).map((c) => c.id));
      for (const c of body.closings) {
        if (known.has(c.id)) {
          accepted.push(c.id);
          continue;
        }
        if (!staffIds.has(c.createdBy)) {
          reject(rejected, c.id, "unknown_staff");
          continue;
        }
        await tx.cashClosing.create({
          data: {
            id: c.id, facilityId: ctx.facilityId, from: d(c.from), to: clampFuture(c.to, now), expected: c.expected, countedCash: c.countedCash,
            note: c.note?.trim() || null, createdAt: clampFuture(c.createdAt, now), createdBy: c.createdBy, deviceId: ctx.deviceId,
          },
        });
        accepted.push(c.id);
      }
    }
  });

  return { accepted, rejected, serverTime: now.toISOString() };
}

/** Prefix from the facility name: "Hôpital Universitaire de Lamesine" → "HUL". */
export function defaultPrefix(name: string): string {
  const letters = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^A-Za-z0-9]+/)
    .filter((w) => w.length > 2 || /^[A-Z0-9]+$/.test(w))
    .map((w) => w[0]!.toUpperCase())
    .join("");
  return (letters || "SW").slice(0, 4);
}

/**
 * Give a number to every listed patient that has none, in the facility's own
 * series. Runs inside the facility lock, so numbers are never issued twice.
 */
export async function assignPatientNumbers(tx: Tx, facilityId: string, patientIds: string[]): Promise<void> {
  if (!patientIds.length) return;
  const missing = await tx.patient.findMany({ where: { facilityId, id: { in: patientIds }, number: null }, orderBy: { createdAt: "asc" }, select: { id: true } });
  if (!missing.length) return;
  const facility = await tx.facility.update({
    where: { id: facilityId },
    data: { patientCounter: { increment: missing.length } },
    select: { name: true, patientPrefix: true, patientCounter: true },
  });
  const prefix = facility.patientPrefix?.trim() || defaultPrefix(facility.name);
  let n = facility.patientCounter - missing.length;
  for (const p of missing) {
    n++;
    await tx.patient.update({ where: { id: p.id }, data: { number: `${prefix}-${String(n).padStart(6, "0")}` } });
  }
}

// ---- Pull --------------------------------------------------------------------

const iso = (v: Date) => v.toISOString();
const isoN = (v: Date | null) => (v ? v.toISOString() : null);

export const toPatient = (p: {
  id: string; ward: string; bed: string | null; mrn: string | null; givenName: string; familyName: string; otherNames: string | null; sex: string;
  birthYear: number | null; birthDate: string | null; birthDatePrecision: string | null; isPregnant: boolean;
  phone: string | null; motherName: string | null; commune: string | null; address: string | null; nationalId: string | null;
  emergencyName: string | null; emergencyRelation: string | null; emergencyPhone: string | null; number: string | null;
  notes: string | null; dischargedAt: Date | null; createdAt: Date; updatedAt: Date; updatedBy: string;
}): Patient => ({
  id: p.id, ward: p.ward, bed: p.bed, mrn: p.mrn, givenName: p.givenName, familyName: p.familyName, otherNames: p.otherNames, sex: p.sex as Patient["sex"],
  birthYear: p.birthYear, birthDate: p.birthDate, birthDatePrecision: p.birthDatePrecision as Patient["birthDatePrecision"], isPregnant: p.isPregnant,
  phone: p.phone, motherName: p.motherName, commune: p.commune, address: p.address, nationalId: p.nationalId,
  emergencyName: p.emergencyName, emergencyRelation: p.emergencyRelation, emergencyPhone: p.emergencyPhone, number: p.number,
  notes: p.notes, dischargedAt: isoN(p.dischargedAt),
  createdAt: iso(p.createdAt), updatedAt: iso(p.updatedAt), updatedBy: p.updatedBy,
});

export const toVisit = (v: {
  id: string; patientId: string; kind: string; service: string; status: string; scheduledFor: Date | null; arrivedAt: Date | null; endedAt: Date | null;
  triageColor: string | null; chiefComplaint: string | null; assignedTo: string | null; note: string | null;
  createdAt: Date; createdBy: string; updatedAt: Date; updatedBy: string;
}): Visit => ({
  id: v.id, patientId: v.patientId, kind: v.kind as Visit["kind"], service: v.service, status: v.status as Visit["status"],
  scheduledFor: isoN(v.scheduledFor), arrivedAt: isoN(v.arrivedAt), endedAt: isoN(v.endedAt),
  triageColor: v.triageColor as Visit["triageColor"], chiefComplaint: v.chiefComplaint, assignedTo: v.assignedTo, note: v.note,
  createdAt: iso(v.createdAt), createdBy: v.createdBy, updatedAt: iso(v.updatedAt), updatedBy: v.updatedBy,
});

export const toObservation = (o: {
  id: string; patientId: string; recordedAt: Date; recordedBy: string; rr: number | null; hr: number | null; sbp: number | null; dbp: number | null;
  tempC: number | null; spo2: number | null; avpu: string | null; sources: unknown; mewsTotal: number; mewsLevel: string; supersedesId: string | null; note: string | null;
  patientScanned: boolean; equipment: unknown; visitId: string | null;
}): Observation => ({
  id: o.id, patientId: o.patientId, recordedAt: iso(o.recordedAt), recordedBy: o.recordedBy,
  rr: o.rr, hr: o.hr, sbp: o.sbp, dbp: o.dbp, tempC: o.tempC, spo2: o.spo2, avpu: o.avpu as Observation["avpu"],
  sources: (o.sources ?? {}) as Observation["sources"], mewsTotal: o.mewsTotal, mewsLevel: o.mewsLevel as Observation["mewsLevel"],
  supersedesId: o.supersedesId, note: o.note,
  patientScanned: o.patientScanned, equipment: (o.equipment ?? {}) as Observation["equipment"], visitId: o.visitId,
});

export const toEquipment = (e: {
  id: string; code: string; name: string; kind: string; serial: string | null; lastCheckedAt: Date | null; active: boolean; updatedAt: Date;
}): Equipment => ({
  id: e.id, code: e.code, name: e.name, kind: e.kind as Equipment["kind"], serial: e.serial,
  lastCheckedAt: isoN(e.lastCheckedAt), active: e.active, updatedAt: iso(e.updatedAt),
});

export const toEscalation = (e: { id: string; observationId: string; patientId: string; action: string; at: Date; by: string; note: string | null }): Escalation => ({
  id: e.id, observationId: e.observationId, patientId: e.patientId, action: e.action as Escalation["action"], at: iso(e.at), by: e.by, note: e.note,
});

export const toItem = (i: { id: string; code: string; nameHt: string; nameFr: string; unit: string; category: string | null; minStock: number; active: boolean; price: number | null; updatedAt: Date }): Item => ({
  id: i.id, code: i.code, nameHt: i.nameHt, nameFr: i.nameFr, unit: i.unit, category: i.category, minStock: i.minStock, active: i.active, price: i.price, updatedAt: iso(i.updatedAt),
});

export const toPrice = (p: { id: string; code: string; name: string; category: string; price: number; active: boolean; updatedAt: Date }): ServicePrice => ({
  id: p.id, code: p.code, name: p.name, category: p.category as ServicePrice["category"], price: p.price, active: p.active, updatedAt: iso(p.updatedAt),
});

export const toCharge = (c: {
  id: string; patientId: string; visitId: string | null; priceId: string | null; itemId: string | null; code: string; description: string;
  quantity: number; unitPrice: number; amount: number; source: string; voidsId: string | null; reason: string | null; createdAt: Date; createdBy: string;
  coverageId?: string | null; insurerShare?: number | null;
}): Charge => ({
  id: c.id, patientId: c.patientId, visitId: c.visitId, priceId: c.priceId, itemId: c.itemId, code: c.code, description: c.description,
  quantity: c.quantity, unitPrice: c.unitPrice, amount: c.amount, source: c.source as Charge["source"], voidsId: c.voidsId, reason: c.reason,
  coverageId: c.coverageId ?? null, insurerShare: c.insurerShare ?? null,
  createdAt: iso(c.createdAt), createdBy: c.createdBy,
});

export const toInsurer = (i: { id: string; code: string; name: string; coveragePercent: number; active: boolean; updatedAt: Date }): Insurer => ({
  id: i.id, code: i.code, name: i.name, coveragePercent: i.coveragePercent, active: i.active, updatedAt: iso(i.updatedAt),
});

export const toCoverage = (c: {
  id: string; patientId: string; insurerId: string; memberNumber: string; holderName: string | null; relation: string; coveragePercent: number | null;
  validUntil: string | null; active: boolean; createdAt: Date; createdBy: string; updatedAt: Date; updatedBy: string;
}): Coverage => ({
  id: c.id, patientId: c.patientId, insurerId: c.insurerId, memberNumber: c.memberNumber, holderName: c.holderName, relation: c.relation as Coverage["relation"],
  coveragePercent: c.coveragePercent, validUntil: c.validUntil, active: c.active, createdAt: iso(c.createdAt), createdBy: c.createdBy, updatedAt: iso(c.updatedAt), updatedBy: c.updatedBy,
});

export const toPayment = (p: {
  id: string; patientId: string; visitId: string | null; amount: number; method: string; reference: string | null; receiptNo: string;
  voidsId: string | null; reason: string | null; createdAt: Date; createdBy: string;
}): Payment => ({
  id: p.id, patientId: p.patientId, visitId: p.visitId, amount: p.amount, method: p.method as Payment["method"], reference: p.reference,
  receiptNo: p.receiptNo, voidsId: p.voidsId, reason: p.reason, createdAt: iso(p.createdAt), createdBy: p.createdBy,
});

export const toNote = (n: {
  id: string; patientId: string; visitId: string | null; kind: string; history: string | null; exam: string | null; assessment: string | null; plan: string | null;
  supersedesId: string | null; createdAt: Date; createdBy: string;
}): ClinicalNote => ({
  id: n.id, patientId: n.patientId, visitId: n.visitId, kind: n.kind as ClinicalNote["kind"], history: n.history, exam: n.exam, assessment: n.assessment, plan: n.plan,
  supersedesId: n.supersedesId, createdAt: iso(n.createdAt), createdBy: n.createdBy,
});

export const toDiagnosis = (d: {
  id: string; patientId: string; visitId: string | null; code: string | null; label: string; primary: boolean; certainty: string; chronic: boolean; removed: boolean;
  supersedesId: string | null; createdAt: Date; createdBy: string;
}): Diagnosis => ({
  id: d.id, patientId: d.patientId, visitId: d.visitId, code: d.code, label: d.label, primary: d.primary, certainty: d.certainty as Diagnosis["certainty"],
  chronic: d.chronic, removed: d.removed, supersedesId: d.supersedesId, createdAt: iso(d.createdAt), createdBy: d.createdBy,
});

export const toAllergy = (a: {
  id: string; patientId: string; substance: string; reaction: string | null; severity: string; removed: boolean; supersedesId: string | null; createdAt: Date; createdBy: string;
}): Allergy => ({
  id: a.id, patientId: a.patientId, substance: a.substance, reaction: a.reaction, severity: a.severity as Allergy["severity"], removed: a.removed,
  supersedesId: a.supersedesId, createdAt: iso(a.createdAt), createdBy: a.createdBy,
});

export const toClosing = (c: { id: string; from: Date; to: Date; expected: unknown; countedCash: number; note: string | null; createdAt: Date; createdBy: string }): CashClosing => ({
  id: c.id, from: iso(c.from), to: iso(c.to), expected: (c.expected ?? {}) as CashClosing["expected"], countedCash: c.countedCash, note: c.note,
  createdAt: iso(c.createdAt), createdBy: c.createdBy,
});

export const toMovement = (m: {
  id: string; itemId: string; type: string; quantity: number; lot: string | null; expiryDate: string | null; location: string | null;
  patientId: string | null; prescriptionId: string | null; at: Date; by: string; note: string | null;
}): StockMovement => ({
  id: m.id, itemId: m.itemId, type: m.type as StockMovement["type"], quantity: m.quantity, lot: m.lot, expiryDate: m.expiryDate,
  location: m.location, patientId: m.patientId, prescriptionId: m.prescriptionId, at: iso(m.at), by: m.by, note: m.note,
});

export const toPrescription = (p: {
  id: string; patientId: string; visitId: string | null; itemId: string | null; drug: string; dose: string; route: string; frequency: string;
  durationDays: number | null; quantity: number; instructions: string | null; allergyOverride: string | null; cancelledAt: Date | null; cancelReason: string | null;
  createdAt: Date; createdBy: string; updatedAt: Date; updatedBy: string;
}): Prescription => ({
  id: p.id, patientId: p.patientId, visitId: p.visitId, itemId: p.itemId, drug: p.drug, dose: p.dose, route: p.route as Prescription["route"],
  frequency: p.frequency as Prescription["frequency"], durationDays: p.durationDays, quantity: p.quantity, instructions: p.instructions,
  allergyOverride: p.allergyOverride, cancelledAt: isoN(p.cancelledAt), cancelReason: p.cancelReason,
  createdAt: iso(p.createdAt), createdBy: p.createdBy, updatedAt: iso(p.updatedAt), updatedBy: p.updatedBy,
});

/** ICD-10 codes in capitals ("B54"); warning signs as "syn:<key>" in lower case. */
export function normalizeTrigger(raw: string): string {
  const t = raw.trim();
  return /^syn:/i.test(t) ? `syn:${t.slice(4).toLowerCase()}` : t.toUpperCase();
}

export const toSurveillance = (e: {
  id: string; caseId: string; patientId: string; visitId: string | null; kind: string; trigger: string | null; label: string | null;
  diagnosisId: string | null; outcome: string | null; note: string | null; createdAt: Date; createdBy: string;
}): SurveillanceEvent => ({
  id: e.id, caseId: e.caseId, patientId: e.patientId, visitId: e.visitId, kind: e.kind as SurveillanceEvent["kind"], trigger: e.trigger, label: e.label,
  diagnosisId: e.diagnosisId, outcome: e.outcome as SurveillanceEvent["outcome"], note: e.note, createdAt: iso(e.createdAt), createdBy: e.createdBy,
});

export const toLabOrder = (o: {
  id: string; patientId: string; visitId: string | null; testCode: string; label: string; urgent: boolean; note: string | null; chargeId: string | null;
  collectedAt: Date | null; collectedBy: string | null; cancelledAt: Date | null; cancelReason: string | null; createdAt: Date; createdBy: string; updatedAt: Date; updatedBy: string;
}): LabOrder => ({
  id: o.id, patientId: o.patientId, visitId: o.visitId, testCode: o.testCode, label: o.label, urgent: o.urgent, note: o.note, chargeId: o.chargeId,
  collectedAt: isoN(o.collectedAt), collectedBy: o.collectedBy, cancelledAt: isoN(o.cancelledAt), cancelReason: o.cancelReason,
  createdAt: iso(o.createdAt), createdBy: o.createdBy, updatedAt: iso(o.updatedAt), updatedBy: o.updatedBy,
});

export const toLabResult = (r: {
  id: string; orderId: string; patientId: string; value: string; unit: string | null; flag: string | null; note: string | null; supersedesId: string | null; createdAt: Date; createdBy: string;
}): LabResult => ({
  id: r.id, orderId: r.orderId, patientId: r.patientId, value: r.value, unit: r.unit, flag: r.flag as LabResult["flag"], note: r.note,
  supersedesId: r.supersedesId, createdAt: iso(r.createdAt), createdBy: r.createdBy,
});

export const toAdmission = (a: {
  id: string; patientId: string; visitId: string | null; ward: string; bed: string | null; reason: string; attendingId: string | null; status: string;
  admittedAt: Date; admittedBy: string; condition: string | null; dischargeDiagnosis: string | null; summary: string | null; dischargeMeds: string | null;
  instructions: string | null; followUpAt: Date | null; followUpNote: string | null; followUpVisitId: string | null; dischargedAt: Date | null; dischargedBy: string | null;
  referTo: string | null; referReason: string | null; referUrgency: string | null; counterReferral: string | null; counterReferralAt: Date | null; updatedAt: Date; updatedBy: string;
}): Admission => ({
  id: a.id, patientId: a.patientId, visitId: a.visitId, ward: a.ward, bed: a.bed, reason: a.reason, attendingId: a.attendingId, status: a.status as Admission["status"],
  admittedAt: iso(a.admittedAt), admittedBy: a.admittedBy, condition: a.condition as Admission["condition"], dischargeDiagnosis: a.dischargeDiagnosis, summary: a.summary,
  dischargeMeds: a.dischargeMeds, instructions: a.instructions, followUpAt: isoN(a.followUpAt), followUpNote: a.followUpNote, followUpVisitId: a.followUpVisitId,
  dischargedAt: isoN(a.dischargedAt), dischargedBy: a.dischargedBy, referTo: a.referTo, referReason: a.referReason, referUrgency: a.referUrgency as Admission["referUrgency"],
  counterReferral: a.counterReferral, counterReferralAt: isoN(a.counterReferralAt), updatedAt: iso(a.updatedAt), updatedBy: a.updatedBy,
});

export const toMedAdmin = (m: { id: string; prescriptionId: string; patientId: string; scheduledFor: Date | null; status: string; note: string | null; createdAt: Date; createdBy: string }): MedAdministration => ({
  id: m.id, prescriptionId: m.prescriptionId, patientId: m.patientId, scheduledFor: isoN(m.scheduledFor), status: m.status as MedAdministration["status"], note: m.note, createdAt: iso(m.createdAt), createdBy: m.createdBy,
});

export const toDeath = (x: {
  id: string; patientId: string; admissionId: string | null; visitId: string | null; diedAt: Date; place: string; causeImmediate: string; causeImmediateCode: string | null;
  causeDueTo: string | null; causeUnderlying: string | null; causeUnderlyingCode: string | null; otherConditions: string | null; manner: string; note: string | null;
  confirmedAt: Date; confirmedBy: string; updatedAt: Date; updatedBy: string;
}): Death => ({
  id: x.id, patientId: x.patientId, admissionId: x.admissionId, visitId: x.visitId, diedAt: iso(x.diedAt), place: x.place as Death["place"], causeImmediate: x.causeImmediate,
  causeImmediateCode: x.causeImmediateCode, causeDueTo: x.causeDueTo, causeUnderlying: x.causeUnderlying, causeUnderlyingCode: x.causeUnderlyingCode, otherConditions: x.otherConditions,
  manner: x.manner as Death["manner"], note: x.note, confirmedAt: iso(x.confirmedAt), confirmedBy: x.confirmedBy, updatedAt: iso(x.updatedAt), updatedBy: x.updatedBy,
});

export const toLegalCase = (c: {
  id: string; patientId: string; visitId: string | null; type: string; kind: string | null; restricted: boolean; circumstances: string | null; injuries: unknown; incapacityDays: number | null;
  authority: string | null; reference: string | null; escortName: string | null; escortBadge: string | null; escortPhone: string | null; restrictions: string[];
  openedAt: Date; openedBy: string; closedAt: Date | null; closedBy: string | null; updatedAt: Date; updatedBy: string;
}): LegalCase => ({
  id: c.id, patientId: c.patientId, visitId: c.visitId, type: c.type as LegalCase["type"], kind: c.kind as LegalCase["kind"], restricted: c.restricted, circumstances: c.circumstances,
  injuries: (Array.isArray(c.injuries) ? c.injuries : []) as LegalCase["injuries"], incapacityDays: c.incapacityDays, authority: c.authority, reference: c.reference,
  escortName: c.escortName, escortBadge: c.escortBadge, escortPhone: c.escortPhone, restrictions: c.restrictions as LegalCase["restrictions"],
  openedAt: iso(c.openedAt), openedBy: c.openedBy, closedAt: isoN(c.closedAt), closedBy: c.closedBy, updatedAt: iso(c.updatedAt), updatedBy: c.updatedBy,
});

export const toLegalEvent = (e: {
  id: string; caseId: string; patientId: string; kind: string; item: string | null; sealNumber: string | null; personName: string | null; personRole: string | null; personId: string | null;
  personPhone: string | null; reference: string | null; ok: boolean | null; note: string | null; createdAt: Date; createdBy: string;
}): LegalEvent => ({
  id: e.id, caseId: e.caseId, patientId: e.patientId, kind: e.kind as LegalEvent["kind"], item: e.item, sealNumber: e.sealNumber, personName: e.personName, personRole: e.personRole,
  personId: e.personId, personPhone: e.personPhone, reference: e.reference, ok: e.ok, note: e.note, createdAt: iso(e.createdAt), createdBy: e.createdBy,
});

export const toStaff = (s: { id: string; name: string; role: string; active: boolean; pinSetAt: Date }): Staff => ({
  id: s.id, name: s.name, role: s.role as Staff["role"], active: s.active, pinSetAt: s.pinSetAt.toISOString(),
});

export async function listStaff(db: Db | Tx, facilityId: string): Promise<Staff[]> {
  const rows = await db.staff.findMany({ where: { facilityId }, orderBy: { name: "asc" }, select: { id: true, name: true, role: true, active: true, pinSetAt: true } });
  return rows.map(toStaff);
}

export const PULL_LIMIT = 500;

export async function pullChanges(db: Db, facilityId: string, cursorRaw: string | null, limit = PULL_LIMIT, now: Date = new Date()): Promise<PullResponse> {
  const cursor = parseCursor(cursorRaw);
  const where = { facilityId, seq: { gt: cursor } };
  const page = { orderBy: { seq: "asc" as const }, take: limit + 1 };

  // All reads must come from ONE snapshot. Otherwise a push committing between
  // two queries could put a later seq in this page and an earlier one in no page.
  const [facility, staff, patients, visits, observations, escalations, items, movements, equipment, prices, charges, payments, closings, notes, diagnoses, allergies, prescriptions, surveillance, labOrders, labResults, admissions, medAdmins, deaths, legalCases, legalEvents, insurers, coverages] = await db.$transaction(
    async (tx) => [
      await tx.facility.findUniqueOrThrow({ where: { id: facilityId }, select: { id: true, name: true, mewsConfig: true } }),
      await listStaff(tx, facilityId),
      await tx.patient.findMany({ where, ...page }),
      await tx.visit.findMany({ where, ...page }),
      await tx.observation.findMany({ where, ...page }),
      await tx.escalation.findMany({ where, ...page }),
      await tx.item.findMany({ where, ...page }),
      await tx.stockMovement.findMany({ where, ...page }),
      await tx.equipment.findMany({ where, ...page }),
      await tx.servicePrice.findMany({ where, ...page }),
      await tx.charge.findMany({ where, ...page }),
      await tx.payment.findMany({ where, ...page }),
      await tx.cashClosing.findMany({ where, ...page }),
      await tx.clinicalNote.findMany({ where, ...page }),
      await tx.diagnosis.findMany({ where, ...page }),
      await tx.allergy.findMany({ where, ...page }),
      await tx.prescription.findMany({ where, ...page }),
      await tx.surveillanceEvent.findMany({ where, ...page }),
      await tx.labOrder.findMany({ where, ...page }),
      await tx.labResult.findMany({ where, ...page }),
      await tx.admission.findMany({ where, ...page }),
      await tx.medAdministration.findMany({ where, ...page }),
      await tx.death.findMany({ where, ...page }),
      await tx.legalCase.findMany({ where, ...page }),
      await tx.legalEvent.findMany({ where, ...page }),
      await tx.insurer.findMany({ where, ...page }),
      await tx.coverage.findMany({ where, ...page }),
    ] as const,
    { isolationLevel: "RepeatableRead", maxWait: 10_000, timeout: 30_000 },
  );

  type Tagged =
    | { seq: bigint; kind: "patients"; v: Patient }
    | { seq: bigint; kind: "visits"; v: Visit }
    | { seq: bigint; kind: "observations"; v: Observation }
    | { seq: bigint; kind: "escalations"; v: Escalation }
    | { seq: bigint; kind: "items"; v: Item }
    | { seq: bigint; kind: "movements"; v: StockMovement }
    | { seq: bigint; kind: "equipment"; v: Equipment }
    | { seq: bigint; kind: "prices"; v: ServicePrice }
    | { seq: bigint; kind: "charges"; v: Charge }
    | { seq: bigint; kind: "payments"; v: Payment }
    | { seq: bigint; kind: "closings"; v: CashClosing }
    | { seq: bigint; kind: "notes"; v: ClinicalNote }
    | { seq: bigint; kind: "diagnoses"; v: Diagnosis }
    | { seq: bigint; kind: "allergies"; v: Allergy }
    | { seq: bigint; kind: "prescriptions"; v: Prescription }
    | { seq: bigint; kind: "surveillance"; v: SurveillanceEvent }
    | { seq: bigint; kind: "labOrders"; v: LabOrder }
    | { seq: bigint; kind: "labResults"; v: LabResult }
    | { seq: bigint; kind: "admissions"; v: Admission }
    | { seq: bigint; kind: "medAdmins"; v: MedAdministration }
    | { seq: bigint; kind: "deaths"; v: Death }
    | { seq: bigint; kind: "legalCases"; v: LegalCase }
    | { seq: bigint; kind: "legalEvents"; v: LegalEvent }
    | { seq: bigint; kind: "insurers"; v: Insurer }
    | { seq: bigint; kind: "coverages"; v: Coverage };

  const all: Tagged[] = [
    ...patients.map((r) => ({ seq: r.seq, kind: "patients" as const, v: toPatient(r) })),
    ...visits.map((r) => ({ seq: r.seq, kind: "visits" as const, v: toVisit(r) })),
    ...observations.map((r) => ({ seq: r.seq, kind: "observations" as const, v: toObservation(r) })),
    ...escalations.map((r) => ({ seq: r.seq, kind: "escalations" as const, v: toEscalation(r) })),
    ...items.map((r) => ({ seq: r.seq, kind: "items" as const, v: toItem(r) })),
    ...movements.map((r) => ({ seq: r.seq, kind: "movements" as const, v: toMovement(r) })),
    ...equipment.map((r) => ({ seq: r.seq, kind: "equipment" as const, v: toEquipment(r) })),
    ...prices.map((r) => ({ seq: r.seq, kind: "prices" as const, v: toPrice(r) })),
    ...charges.map((r) => ({ seq: r.seq, kind: "charges" as const, v: toCharge(r) })),
    ...payments.map((r) => ({ seq: r.seq, kind: "payments" as const, v: toPayment(r) })),
    ...closings.map((r) => ({ seq: r.seq, kind: "closings" as const, v: toClosing(r) })),
    ...notes.map((r) => ({ seq: r.seq, kind: "notes" as const, v: toNote(r) })),
    ...diagnoses.map((r) => ({ seq: r.seq, kind: "diagnoses" as const, v: toDiagnosis(r) })),
    ...allergies.map((r) => ({ seq: r.seq, kind: "allergies" as const, v: toAllergy(r) })),
    ...prescriptions.map((r) => ({ seq: r.seq, kind: "prescriptions" as const, v: toPrescription(r) })),
    ...surveillance.map((r) => ({ seq: r.seq, kind: "surveillance" as const, v: toSurveillance(r) })),
    ...labOrders.map((r) => ({ seq: r.seq, kind: "labOrders" as const, v: toLabOrder(r) })),
    ...labResults.map((r) => ({ seq: r.seq, kind: "labResults" as const, v: toLabResult(r) })),
    ...admissions.map((r) => ({ seq: r.seq, kind: "admissions" as const, v: toAdmission(r) })),
    ...medAdmins.map((r) => ({ seq: r.seq, kind: "medAdmins" as const, v: toMedAdmin(r) })),
    ...deaths.map((r) => ({ seq: r.seq, kind: "deaths" as const, v: toDeath(r) })),
    ...legalCases.map((r) => ({ seq: r.seq, kind: "legalCases" as const, v: toLegalCase(r) })),
    ...legalEvents.map((r) => ({ seq: r.seq, kind: "legalEvents" as const, v: toLegalEvent(r) })),
    ...insurers.map((r) => ({ seq: r.seq, kind: "insurers" as const, v: toInsurer(r) })),
    ...coverages.map((r) => ({ seq: r.seq, kind: "coverages" as const, v: toCoverage(r) })),
  ].sort((a, b) => (a.seq < b.seq ? -1 : a.seq > b.seq ? 1 : 0));

  const taken = all.slice(0, limit);
  const changes: PullResponse["changes"] = { patients: [], visits: [], observations: [], escalations: [], items: [], movements: [], equipment: [], prices: [], charges: [], payments: [], closings: [], notes: [], diagnoses: [], allergies: [], prescriptions: [], surveillance: [], labOrders: [], labResults: [], admissions: [], medAdmins: [], deaths: [], legalCases: [], legalEvents: [], insurers: [], coverages: [] };
  for (const t of taken) (changes[t.kind] as unknown[]).push(t.v);

  return {
    cursor: (taken.length ? taken[taken.length - 1]!.seq : cursor).toString(),
    hasMore: all.length > limit,
    serverTime: now.toISOString(),
    facility: { id: facility.id, name: facility.name, mewsConfig: facility.mewsConfig ?? null },
    staff,
    changes,
  };
}

export function parseCursor(raw: string | null | undefined): bigint {
  if (!raw || !/^\d{1,19}$/.test(raw)) return 0n;
  return BigInt(raw);
}
