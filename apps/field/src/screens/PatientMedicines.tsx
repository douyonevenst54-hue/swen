import type { MessageKey } from "@swen/core";
import { useEffect, useState } from "react";
import { useApp, useSession } from "../app/store";
import { DOCTOR_ROLES } from "../lib/clinical";
import { cancelPrescription, prescriptionsFor, type PrescriptionView } from "../lib/prescriptions";
import { ReasonSheet } from "./Bill";
import { rxSummary } from "./Prescribe";

/** The patient's medicines: what is active, what was given, and (for doctors) stopping one. */
export function PatientMedicines({ patientId }: { patientId: string }) {
  const { t, dataVersion, changed } = useApp();
  const session = useSession();
  const [lines, setLines] = useState<PrescriptionView[]>([]);
  const [stopping, setStopping] = useState<PrescriptionView | null>(null);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => void prescriptionsFor(patientId).then(setLines), [patientId, dataVersion]);
  if (lines.length === 0) return null;
  const isDoctor = DOCTOR_ROLES.has(session.staff.role);
  const shown = showAll ? lines : lines.slice(0, 6);
  return (
    <section className="panel">
      <div className="row-between">
        <h2>{t("rx.prescriptions")}</h2>
        <a className="link-button" href={`#/patient/${patientId}/prescription`}>
          {t("rx.print")}
        </a>
      </div>
      <ul className="plain-list">
        {shown.map((l) => (
          <li key={l.id} className={`row-between${l.state === "cancelled" ? " muted" : ""}`}>
            <span>
              <strong>{l.drug}</strong>
              <small className="block">{rxSummary(t, l)}</small>
              {l.cancelReason && <small className="block">{l.cancelReason}</small>}
            </span>
            <span className="stack-tight end">
              <span className="tag">{t(`rx.state.${l.state}` as MessageKey)}</span>
              {isDoctor && l.state !== "cancelled" && l.state !== "dispensed" && (
                <button type="button" className="link-button" onClick={() => setStopping(l)}>
                  {t("rx.cancel")}
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {lines.length > 6 && !showAll && (
        <button type="button" className="link-button" onClick={() => setShowAll(true)}>
          +{lines.length - 6}
        </button>
      )}
      {stopping && (
        <ReasonSheet
          title={`${t("rx.cancel")}: ${stopping.drug}`}
          label={t("rx.cancelReason")}
          onClose={() => setStopping(null)}
          onConfirm={async (reason) => {
            await cancelPrescription(session, stopping.id, reason);
            setStopping(null);
            changed();
          }}
        />
      )}
    </section>
  );
}
