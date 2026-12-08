import { ageInYears } from "@swen/core";
import { useEffect, useState } from "react";
import { Empty, TopBar } from "../app/components";
import { go } from "../app/router";
import { useApp, useSession } from "../app/store";
import { prescriptionsFor, type PrescriptionView } from "../lib/prescriptions";
import { getPatient, getVisit, type LocalPatient } from "../lib/repo";
import { rxSummary } from "./Prescribe";

/** The prescription (òdonans) to print and give to the patient: one visit's, or all active ones. */
export function PrescriptionPrint({ patientId, visitId }: { patientId?: string; visitId?: string }) {
  const { t, roster, device, fmtTime } = useApp();
  const session = useSession();
  const [patient, setPatient] = useState<LocalPatient | null>(null);
  const [lines, setLines] = useState<PrescriptionView[] | null>(null);

  useEffect(() => {
    void (async () => {
      const pid = patientId ?? (visitId ? (await getVisit(visitId))?.patientId : undefined);
      if (!pid) return setLines([]);
      setPatient(await getPatient(session, pid));
      const all = (await prescriptionsFor(pid)).filter((l) => l.state !== "cancelled");
      setLines(visitId ? all.filter((l) => l.visitId === visitId) : all.filter((l) => l.state !== "dispensed"));
    })();
  }, [patientId, visitId, session]);

  const prescriber = lines?.[0] ? (roster.find((s) => s.id === lines[0]!.createdBy)?.name ?? "") : "";
  const age = patient ? ageInYears(patient.birthYear) : null;
  return (
    <>
      <TopBar
        title={t("rx.printTitle")}
        backTo={patient ? `/patient/${patient.id}` : "/"}
        actions={
          <button className="btn btn-primary" onClick={() => window.print()}>
            {t("receipt.print")}
          </button>
        }
      />
      <main className="content narrow">
        {lines === null ? null : lines.length === 0 ? (
          <Empty>{t("rx.none")}</Empty>
        ) : (
          <article className="receipt rx-print">
            <header>
              <strong>{device?.facility.name}</strong>
              <span>{t("rx.printTitle")}</span>
              <span>{fmtTime(lines[0]!.createdAt)}</span>
            </header>
            <p>
              <strong>{patient ? `${patient.givenName} ${patient.familyName}` : ""}</strong>
              <br />
              {[patient?.number, age != null ? t("patients.age", { n: age }) : null].filter(Boolean).join(" · ")}
            </p>
            <ol className="rx-lines">
              {lines.map((l) => (
                <li key={l.id}>
                  <strong>{l.drug}</strong>
                  {!l.itemId && <em> — {t("rx.outside")}</em>}
                  <div>{rxSummary(t, l)}</div>
                </li>
              ))}
            </ol>
            <footer>
              {prescriber}
              <br />
              ____________________
            </footer>
          </article>
        )}
        <button className="btn btn-quiet no-print" onClick={() => go("/queue")}>
          {t("queue.title")}
        </button>
      </main>
    </>
  );
}
