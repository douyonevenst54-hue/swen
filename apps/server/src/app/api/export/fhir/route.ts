import { fhirAllergy, fhirBundle, fhirCondition, fhirEncounter, fhirLabResult, fhirMedicationRequest, fhirPatient, fhirVitals, latestResults } from "@swen/core";
import { isAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { logExport } from "@/lib/export-log";
import { currentFacility } from "@/lib/facility";

export const dynamic = "force-dynamic";

/**
 * FHIR R4 export (JSON Bundle).
 * - ?patient=<id>: one patient's record (Patient, Encounters, Conditions, Allergies, vital signs, lab results, medicines).
 * - ?resource=Patient: every patient as a transaction bundle, for the national client registry (OpenCR).
 * Add &type=transaction to get PUT requests instead of a plain collection.
 */
export async function GET(req: Request) {
  if (!(await isAdmin())) return new Response("Unauthorized", { status: 401 });
  const { facility } = await currentFacility();
  if (!facility) return new Response("No facility", { status: 404 });
  const q = new URL(req.url).searchParams;
  const fac = { id: facility.id, name: facility.name };
  const w = { facilityId: facility.id };
  const deathsOf = async (ids: string[]) => new Map((await db().death.findMany({ where: { ...w, patientId: { in: ids } }, select: { patientId: true, diedAt: true } })).map((d) => [d.patientId, d.diedAt]));
  const file = (body: unknown, name: string) =>
    new Response(JSON.stringify(body, null, 1), {
      headers: { "Content-Type": "application/fhir+json; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
    });

  const patientId = q.get("patient");
  if (patientId) {
    if (!/^[0-9a-f-]{36}$/i.test(patientId)) return new Response("Bad id", { status: 400 });
    const p = await db().patient.findFirst({ where: { ...w, id: patientId } });
    if (!p) return new Response("Not found", { status: 404 });
    const [visits, dx, allergies, obs, rx, orders, results, deaths] = await Promise.all([
      db().visit.findMany({ where: { ...w, patientId }, orderBy: { createdAt: "asc" } }),
      db().diagnosis.findMany({ where: { ...w, patientId }, orderBy: { createdAt: "asc" } }),
      db().allergy.findMany({ where: { ...w, patientId }, orderBy: { createdAt: "asc" } }),
      db().observation.findMany({ where: { ...w, patientId }, orderBy: { recordedAt: "asc" } }),
      db().prescription.findMany({ where: { ...w, patientId }, orderBy: { createdAt: "asc" } }),
      db().labOrder.findMany({ where: { ...w, patientId } }),
      db().labResult.findMany({ where: { ...w, patientId } }),
      deathsOf([patientId]),
    ]);
    // Only what is still true: removed or replaced diagnoses/allergies and corrected vitals are left out.
    const replacedDx = new Set(dx.map((d) => d.supersedesId).filter(Boolean));
    const replacedAl = new Set(allergies.map((a) => a.supersedesId).filter(Boolean));
    const replacedObs = new Set(obs.map((o) => o.supersedesId).filter(Boolean));
    const latest = latestResults(results.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })));
    const resources = [
      fhirPatient({ ...p, deceasedAt: deaths.get(patientId) ?? null }, fac),
      ...visits.map(fhirEncounter),
      ...dx.filter((d) => !d.removed && !replacedDx.has(d.id)).map(fhirCondition),
      ...allergies.filter((a) => !a.removed && !replacedAl.has(a.id)).map(fhirAllergy),
      ...obs.filter((o) => !replacedObs.has(o.id)).flatMap(fhirVitals),
      ...orders.flatMap((o) => {
        const r = latest.get(o.id);
        return r && !o.cancelledAt ? [fhirLabResult(o, { ...r, createdAt: new Date(r.createdAt) })] : [];
      }),
      ...rx.map(fhirMedicationRequest),
    ];
    await logExport(facility.id, "fhir_patient", p.number ?? p.id, resources.length);
    return file(fhirBundle(resources, q.get("type") === "transaction" ? "transaction" : "collection"), `swen-${p.number ?? p.id}.fhir.json`);
  }

  if (q.get("resource") === "Patient") {
    const patients = await db().patient.findMany({ where: w, orderBy: { createdAt: "asc" } });
    const deaths = await deathsOf(patients.map((p) => p.id));
    const resources = patients.map((p) => fhirPatient({ ...p, deceasedAt: deaths.get(p.id) ?? null }, fac));
    await logExport(facility.id, "fhir_patients", "all", resources.length);
    return file(fhirBundle(resources, q.get("type") === "collection" ? "collection" : "transaction"), `swen-patients-${new Date().toISOString().slice(0, 10)}.fhir.json`);
  }
  return new Response("Use ?patient=<id> or ?resource=Patient", { status: 400 });
}
