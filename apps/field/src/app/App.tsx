import { useRegisterSW } from "virtual:pwa-register/react";
import { Enroll } from "../screens/Enroll";
import { Escalate } from "../screens/Escalate";
import { Inventory } from "../screens/Inventory";
import { ItemView } from "../screens/ItemView";
import { PatientForm } from "../screens/PatientForm";
import { PatientView } from "../screens/PatientView";
import { Queue } from "../screens/Queue";
import { Bill } from "../screens/Bill";
import { CashClose } from "../screens/CashClose";
import { Cashier } from "../screens/Cashier";
import { Receipt } from "../screens/Receipt";
import { Triage } from "../screens/Triage";
import { Consult } from "../screens/Consult";
import { Dispense, Pharmacy } from "../screens/Pharmacy";
import { PrescriptionPrint } from "../screens/PrescriptionPrint";
import { CaseView, Protocol, SurveillanceList } from "../screens/Surveillance";
import { LabList, LabPatient } from "../screens/Lab";
import { AppointmentsDay, BookScreen } from "../screens/Appointments";
import { AdmitScreen, DischargeScreen, Handover, StayPrint, StayView } from "../screens/Inpatient";
import { BodyTag, DeathCertificate, DeathForm, DeathView, LegalCaseView, MedicoLegalCertificate, Mortuary } from "../screens/Legal";
import { RecordVitals } from "../screens/RecordVitals";
import { Settings } from "../screens/Settings";
import { Unlock } from "../screens/Unlock";
import { Ward } from "../screens/Ward";
import { useRoute } from "./router";
import { useApp, useSession } from "./store";

export function App() {
  const { phase } = useApp();
  const {
    needRefresh: [updateReady],
    updateServiceWorker,
  } = useRegisterSW({ immediate: true });

  if (phase === "loading") return <div className="splash" aria-busy="true" />;
  if (phase === "enroll") return <Enroll />;
  if (phase === "locked") return <Unlock />;
  return <Unlocked updateReady={updateReady} onUpdate={() => void updateServiceWorker(true)} />;
}

function Unlocked({ updateReady, onUpdate }: { updateReady: boolean; onUpdate: () => void }) {
  const { path, query } = useRoute();
  const session = useSession();
  const [a, b, c] = path;
  const year = Number(query.get("year"));
  if (a === "register") return <PatientForm mode="desk" prefillName={query.get("name")} prefillYear={year > 1900 ? year : null} />;
  if (a === "cashier") return b === "close" ? <CashClose /> : <Cashier />;
  if (a === "receipt" && b) return <Receipt paymentId={b} />;
  if (a === "patient" && b && c === "bill") return <Bill patientId={b} />;
  if (a === "queue") return <Queue key={query.get("checkin") ?? ""} checkInId={query.get("checkin")} />;
  if (a === "visit" && b && c === "triage") return <Triage visitId={b} />;
  if (a === "visit" && b && c === "consult") return <Consult key={b} visitId={b} />;
  if (a === "visit" && b && c === "prescription") return <PrescriptionPrint key={b} visitId={b} />;
  if (a === "patient" && b && c === "prescription") return <PrescriptionPrint key={b} patientId={b} />;
  if (a === "visit" && b && c === "protocol") return <Protocol key={b} visitId={b} next={query.get("next")} />;
  if (a === "surveillance") return b ? <CaseView key={b} caseId={b} /> : <SurveillanceList />;
  if (a === "patient" && b && c === "book") return <BookScreen key={b} patientId={b} />;
  if (a === "appointments") return <AppointmentsDay day={query.get("day")} />;
  if (a === "patient" && b && c === "admit") return <AdmitScreen key={b} patientId={b} visitId={query.get("visit")} />;
  if (a === "stay" && b) return c === "discharge" ? <DischargeScreen key={b} admissionId={b} /> : c === "print" ? <StayPrint key={b} admissionId={b} /> : <StayView key={b} admissionId={b} />;
  if (a === "patient" && b && c === "death") return <DeathForm key={b} patientId={b} />;
  if (a === "death" && b) return c === "certificate" ? <DeathCertificate key={b} deathId={b} /> : c === "tag" ? <BodyTag key={b} deathId={b} /> : <DeathView key={b} deathId={b} />;
  if (a === "legal" && b) return c === "certificate" ? <MedicoLegalCertificate key={b} caseId={b} /> : <LegalCaseView key={b} caseId={b} />;
  if (a === "mortuary") return <Mortuary />;
  if (a === "handover") return <Handover ward={query.get("ward")} />;
  if (a === "lab") return b ? <LabPatient key={b} patientId={b} /> : <LabList />;
  if (a === "pharmacy") return b ? <Dispense key={b} patientId={b} /> : <Pharmacy />;
  if (a === "patient" && b === "new") return <PatientForm />;
  if (a === "patient" && b && c === "edit") return <PatientForm id={b} />;
  if (a === "patient" && b && c === "vitals")
    return <RecordVitals key={`${b}-${query.get("correct")}`} patientId={b} correctId={query.get("correct")} visitId={query.get("visit")} next={query.get("next")} />;
  if (a === "patient" && b) return <PatientView id={b} />;
  if (a === "escalate" && b) return <Escalate observationId={b} />;
  if (a === "inventory") return <Inventory />;
  if (a === "item" && b) return <ItemView id={b} />;
  if (a === "settings") return <Settings updateReady={updateReady} onUpdate={onUpdate} />;
  if (a === "ward") return <Ward />;
  // Home: the front desk and doctors start at the queue, nurses on the ward.
  if (session.staff.role === "cashier") return <Cashier />;
  if (session.staff.role === "pharmacy") return <Pharmacy />;
  if (session.staff.role === "focal") return <SurveillanceList />;
  if (session.staff.role === "lab") return <LabList />;
  return session.staff.role === "reception" || session.staff.role === "doctor" ? <Queue /> : <Ward />;
}
