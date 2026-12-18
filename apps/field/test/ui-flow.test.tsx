// @vitest-environment jsdom
/**
 * Drives the real UI (jsdom) against a running Swen server: set up the
 * device, unlock with the keypad, admit a patient, record dangerous vitals,
 * record the escalation, dispense supplies, sync. Enable with:
 *   SWEN_E2E_SERVER=http://localhost:3000 SWEN_E2E_UI_CODE=ABCD-2345 SWEN_E2E_PIN=111111
 */
import "fake-indexeddb/auto";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterAll, describe, expect, it } from "vitest";


const SERVER = process.env.SWEN_E2E_SERVER;
const CODE = process.env.SWEN_E2E_UI_CODE;
const PIN = process.env.SWEN_E2E_PIN ?? "111111";
const suite = SERVER && CODE ? describe : describe.skip;

afterAll(cleanup);

const typeInto = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
const field = (label: RegExp) => screen.getByLabelText(label, { selector: "input, textarea, select" });

suite("field app UI flow (Kreyòl)", () => {
  it("enrolls, unlocks, records vitals with escalation, dispenses and syncs", async () => {
    window.location.hash = "#/";
    const { App } = await import("../src/app/App");
    const { AppProvider } = await import("../src/app/store");
    render(
      <AppProvider>
        <App />
      </AppProvider>,
    );

    // ---- Enroll -------------------------------------------------------------
    await screen.findByText("Prepare aparèy sa a");
    typeInto(field(/Adrès sèvè a/), SERVER!);
    typeInto(field(/Kòd konfigirasyon/), CODE!);
    typeInto(field(/Non aparèy la/), "UI test tablet");
    fireEvent.click(screen.getByRole("button", { name: "Prepare aparèy la" }));

    // ---- Unlock with the keypad -------------------------------------------------
    await screen.findByText("Kiyès k ap travay?", {}, { timeout: 10_000 });
    fireEvent.click(await screen.findByRole("radio", { name: /Enfimyè Demo/ }));
    for (const d of PIN) fireEvent.click(screen.getByRole("button", { name: d }));
    fireEvent.click(screen.getByRole("button", { name: "Louvri" }));

    // ---- Ward → new patient ----------------------------------------------------------
    await screen.findByRole("button", { name: /Nouvo pasyan/ }, { timeout: 10_000 });
    act(() => {
      window.location.hash = "#/patient/new";
    });
    await screen.findByLabelText(/Prenon/);
    typeInto(field(/Prenon/), "Rose");
    typeInto(field(/Non fanmi/), "Toussaint");
    typeInto(field(/^Sal/), "Sal UI");
    typeInto(field(/Kabann/), "7");
    typeInto(field(/Ane nesans/), "1968");
    fireEvent.click(screen.getByRole("button", { name: "Anrejistre epi pran siy vital" }));

    // ---- Record vitals: live score goes HIGH ------------------------------------------
    await screen.findByText("Pran siy vital", { selector: "h1" });
    const patientId = window.location.hash.split("/")[2]!;

    // ---- Wristband check: a wrong wristband is caught, the right one confirms ----
    fireEvent.click(screen.getByRole("button", { name: "Eskane braslè" }));
    typeInto(await screen.findByLabelText("Oswa tape kòd la"), "SWEN:PT:00000000-0000-4000-8000-000000000001");
    fireEvent.click(screen.getByRole("button", { name: "Konfime" }));
    await screen.findByText(/SE PA BON PASYAN AN/);
    expect((screen.getByRole("button", { name: "Anrejistre siy vital yo" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getAllByRole("button", { name: "Eskane braslè" })[0]!);
    typeInto(await screen.findByLabelText("Oswa tape kòd la"), `SWEN:PT:${patientId}`);
    fireEvent.click(screen.getByRole("button", { name: "Konfime" }));
    await screen.findByText(/Idantite pasyan an konfime/);
    typeInto(field(/Respirasyon/), "32");
    typeInto(field(/Batman kè/), "118");
    typeInto(field(/Tansyon sistolik/), "86");
    typeInto(field(/Tansyon dyastolik/), "50");
    typeInto(field(/Tanperati/), "39,2"); // French-style decimal comma
    typeInto(field(/Oksijèn nan san/), "88");
    fireEvent.click(screen.getByRole("radio", { name: /Reponn lè w pale/ }));
    // RR 32→3, HR 118→2, SBP 86→1, T 39.2→2, V→1 = 9
    const panel = await screen.findByText("IJAN: rele doktè a kounye a");
    expect(panel.closest(".mews-panel")?.querySelector(".mews-number")?.textContent).toBe("9");
    fireEvent.click(screen.getByRole("button", { name: "Anrejistre siy vital yo" }));

    // ---- Escalation -----------------------------------------------------------------
    await screen.findByText("Kisa w fè?", {}, { timeout: 5000 });
    fireEvent.click(screen.getByLabelText("Mwen rele doktè a"));
    fireEvent.click(screen.getByRole("button", { name: "Anrejistre aksyon an" }));

    // ---- Patient view shows the score and the recorded action ---------------------------
    await screen.findByText(/Mwen rele doktè a —/, {}, { timeout: 5000 });
    expect(screen.getByText(/✓ Braslè eskane/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Rose Toussaint" })).toBeTruthy();

    // ---- Inventory: dispense 2 using FEFO ------------------------------------------------
    act(() => {
      window.location.hash = "#/inventory";
    });
    const list = await screen.findByRole("list", {}, { timeout: 5000 });
    const firstItem = within(list).getAllByRole("link")[0]!;
    fireEvent.click(firstItem);
    act(() => {
      window.location.hash = firstItem.getAttribute("href")!;
    });
    await screen.findByText(/^Pran nan lo|Kantite/, {}, { timeout: 5000 });
    // The first download comes in pages on a busy server: read the stock once it has all arrived.
    await waitFor(() => expect(document.querySelector(".sync-pill")?.className).toMatch(/sync-ok/), { timeout: 20_000 });
    const before = Number(document.querySelector(".stock-number")!.textContent);
    typeInto(field(/Kantite/), "2");
    await screen.findByText(/Pran nan lo .* an premye/);
    fireEvent.click(screen.getAllByRole("button", { name: "Bay" }).find((b) => b.classList.contains("btn-lg"))!);
    await screen.findByText("Anrejistre", { selector: ".banner div" });
    await waitFor(() => expect(Number(document.querySelector(".stock-number")!.textContent)).toBe(before - 2));

    // ---- Front desk: search, register, check in -------------------------------------------
    act(() => {
      window.location.hash = "#/queue";
    });
    typeInto(await screen.findByLabelText("Chèche"), "Jan Batis Pyè");
    fireEvent.click(await screen.findByRole("button", { name: "+ Anrejistre yon nouvo pasyan" }));
    await screen.findByRole("button", { name: "Anrejistre epi mete l nan liy lan" });
    expect((field(/Prenon/) as HTMLInputElement).value).toBe("Jan");
    expect((field(/Non fanmi/) as HTMLInputElement).value).toBe("Batis Pyè");
    fireEvent.click(screen.getByRole("radio", { name: "Gason" }));
    typeInto(field(/Ane nesans/), "1975");
    typeInto(field(/Non manman/), "Rose");
    typeInto(field(/Komin/), "Mirebalais");
    fireEvent.click(screen.getByRole("button", { name: "Anrejistre epi mete l nan liy lan" }));
    // A rerun against the same server finds the earlier record: keep this one separate.
    const firstSheet = await screen.findByRole("dialog");
    if (within(firstSheet).queryByText("Èske se menm moun nan?")) fireEvent.click(within(firstSheet).getByRole("button", { name: /Se pa menm moun nan/ }));

    // Check-in sheet opens for the new patient.
    const checkin = await screen.findByRole("dialog", { name: "Mete nan liy atant" }, { timeout: 5000 });
    const deskPatientId = new URLSearchParams(window.location.hash.split("?")[1]).get("checkin")!;
    // The service list comes from the price list's consultation lines.
    expect((within(checkin).getByLabelText("Sèvis") as HTMLSelectElement).value).toBe("Konsiltasyon jeneral");
    typeInto(within(checkin).getByLabelText(/Poukisa li vini/), "Lafyèv 3 jou");
    fireEvent.click(within(checkin).getByRole("button", { name: "Mete l nan liy lan" }));
    await screen.findByRole("heading", { name: /Ap tann triyaj/ });
    const rowOf = () => document.querySelector(`.queue-row a[href="#/patient/${deskPatientId}"]`)?.closest("li") as HTMLElement;
    await waitFor(() => expect(rowOf()).toBeTruthy());
    const waitingRow = rowOf();
    expect(within(waitingRow).getByText(/Lafyèv 3 jou/)).toBeTruthy();

    // ---- Triage: orange, then normal vitals, back to the queue --------------------------------
    fireEvent.click(within(waitingRow).getByRole("button", { name: "Fè triyaj" }));
    fireEvent.click(await screen.findByRole("radio", { name: /Oranj/ }));
    fireEvent.click(screen.getByRole("button", { name: "Anrejistre epi pran siy vital" }));
    await screen.findByText("Pran siy vital", { selector: "h1" });
    typeInto(field(/Respirasyon/), "16");
    typeInto(field(/Batman kè/), "80");
    typeInto(field(/Tansyon sistolik/), "120");
    typeInto(field(/Tansyon dyastolik/), "80");
    typeInto(field(/Tanperati/), "37");
    typeInto(field(/Oksijèn nan san/), "98");
    fireEvent.click(screen.getByRole("radio", { name: /Reveye/ }));
    fireEvent.click(screen.getByRole("button", { name: "Anrejistre siy vital yo" }));
    await screen.findByRole("heading", { name: /Ap tann doktè/ }, { timeout: 5000 });
    const triagedRow = rowOf();
    expect(within(triagedRow).getByText("Oranj")).toBeTruthy();

    // The patient now waits for the doctor (see the doctor's part below).

    // ---- The French spelling finds the same person ------------------------------------------
    typeInto(screen.getByLabelText("Chèche"), "Jean Baptiste Pierre");
    const found = (await screen.findAllByText(/Jan Batis Pyè/, { selector: ".result-main strong" }))[0]!;
    expect(found.closest("li")!.textContent).toMatch(/Mirebalais/);

    // ---- Registering him again offers the existing record --------------------------------------
    act(() => {
      window.location.hash = "#/register?name=Jean%20Baptiste%20Pierre&year=1975";
    });
    await screen.findByRole("button", { name: "Anrejistre epi mete l nan liy lan" });
    fireEvent.click(screen.getByRole("radio", { name: "Gason" }));
    fireEvent.click(screen.getByRole("button", { name: "Anrejistre epi mete l nan liy lan" }));
    const dup = await screen.findByRole("dialog", { name: "Èske se menm moun nan?" });
    expect(within(dup).getAllByText(/menm non/).length).toBeGreaterThan(0);
    fireEvent.click(within(dup).getAllByRole("button", { name: /Se menm moun nan/ })[0]!);
    const again = await screen.findByRole("dialog", { name: "Mete nan liy atant" });
    fireEvent.click(within(again).getByRole("button", { name: "Anile" }));

    // ---- Sync: nothing left pending --------------------------------------------------------
    act(() => {
      window.location.hash = "#/settings";
    });
    fireEvent.click(await screen.findByRole("button", { name: "Senkronize kounye a" }));
    await waitFor(() => expect(screen.getAllByText("Tout bagay anrejistre sou sèvè a").length).toBeGreaterThan(0), { timeout: 15_000 });

    // The server issued a patient number, and it came back to the tablet.
    act(() => {
      window.location.hash = `#/patient/${patientId}`;
    });
    await waitFor(() => expect(document.querySelector(".topbar-title p")?.textContent).toMatch(/^[A-Z0-9]+-\d{6}/), { timeout: 5000 });
    // A nurse sees no money: no bill button on the patient page.
    expect(screen.queryByRole("link", { name: /Bòdwo/ })).toBeNull();

    // ---- Doctor: calls the patient in, records an allergy and a diagnosis, finishes ------------
    act(() => {
      window.location.hash = "#/ward";
    });
    fireEvent.click(await screen.findByRole("button", { name: "Fèmen" }));
    fireEvent.click(await screen.findByRole("radio", { name: /Doktè Demo/ }, { timeout: 10_000 }));
    for (const d of "222222") fireEvent.click(screen.getByRole("button", { name: d }));
    fireEvent.click(screen.getByRole("button", { name: "Louvri" }));
    await screen.findByRole("heading", { name: /Ap tann doktè/ }, { timeout: 10_000 });
    const doctorRow = document.querySelector(`.queue-row a[href="#/patient/${deskPatientId}"]`)!.closest("li")!;
    fireEvent.click(within(doctorRow as HTMLElement).getByRole("button", { name: "Rele l antre" }));
    await waitFor(() => expect(document.querySelector("h1")?.textContent).toMatch(/^Konsiltasyon: Jan Batis Pyè/), { timeout: 5000 });
    // The main complaint from the front desk starts the history.
    await waitFor(() => expect((screen.getByLabelText(/Istwa maladi a/) as HTMLTextAreaElement).value).toBe("Lafyèv 3 jou"));
    typeInto(screen.getByLabelText(/Egzamen fizik/), "T 39, pa gen rèd nan kou");

    fireEvent.click(screen.getByRole("button", { name: "+ Ajoute yon alèji" }));
    typeInto(screen.getByLabelText(/Sa ki ba l alèji/), "Penisilin");
    fireEvent.click(screen.getByRole("radio", { name: "Grav" }));
    fireEvent.click(screen.getByRole("button", { name: "Ajoute yon alèji" }));
    await screen.findByText(/ALÈJI: Penisilin/);

    typeInto(screen.getByLabelText(/Chèche yon dyagnostik/), "malarya");
    fireEvent.click(await screen.findByRole("button", { name: /^Malarya B54/ }));
    expect(screen.getAllByText("Maladi pou deklare").length).toBeGreaterThan(0);
    typeInto(screen.getByLabelText(/Plan \(tretman/), "TDR malarya, Parasetamòl");

    // Prescribe: Amoxicillin is a penicillin, so the allergy blocks it until a reason is given.
    typeInto(screen.getByLabelText("Medikaman (tape 2 lèt)"), "Amok");
    const amoxButton = await screen.findByRole("button", { name: /Amoksisilin 500 mg/ });
    expect(within(amoxButton).getByText("Alèji")).toBeTruthy();
    fireEvent.click(amoxButton);
    await screen.findByText(/Pasyan sa a alèjik a: Penisilin/);
    fireEvent.change(screen.getByLabelText("Konbyen fwa"), { target: { value: "bid" } });
    fireEvent.change(screen.getByLabelText("Jou"), { target: { value: "5" } });
    expect((screen.getByLabelText(/^Kantite pou bay/) as HTMLInputElement).value).toBe("10");
    expect((screen.getByRole("button", { name: "Mete l nan preskripsyon an" }) as HTMLButtonElement).disabled).toBe(true);
    typeInto(screen.getByLabelText("Rezon pou preskri malgre alèji a"), "Alèji a se gratèl sèlman, pa gen lòt opsyon");
    fireEvent.click(screen.getByRole("button", { name: "Mete l nan preskripsyon an" }));
    typeInto(screen.getByLabelText("Medikaman (tape 2 lèt)"), "Parasetam");
    fireEvent.click(await screen.findByRole("button", { name: /Parasetamòl 500 mg/ }));
    fireEvent.change(screen.getByLabelText("Jou"), { target: { value: "3" } });
    expect((screen.getByLabelText(/^Kantite pou bay/) as HTMLInputElement).value).toBe("9");
    fireEvent.click(screen.getByRole("button", { name: "Mete l nan preskripsyon an" }));
    typeInto(screen.getByLabelText("Medikaman (tape 2 lèt)"), "Vitamin C");
    fireEvent.click(await screen.findByRole("button", { name: /Pa nan stòk nou: «Vitamin C»/ }));
    fireEvent.click(screen.getByRole("button", { name: "Mete l nan preskripsyon an" }));

    // Lab tests: glucose (urgent), blood group, and haemoglobin (priced: it goes on the bill).
    const findTest = screen.getByLabelText("Chèche yon egzamen");
    typeInto(findTest, "Sik");
    fireEvent.click(await screen.findByRole("button", { name: /^Sik nan san/ }));
    fireEvent.click(within(screen.getByText("Sik nan san", { selector: ".dx-row strong" }).closest(".dx-row") as HTMLElement).getByLabelText("Ijan"));
    typeInto(findTest, "Gwoup");
    fireEvent.click(await screen.findByRole("button", { name: /^Gwoup san/ }));
    typeInto(findTest, "Emoglobin");
    const hbChip = await screen.findByRole("button", { name: /^Emoglobin/ });
    expect(hbChip.textContent).toMatch(/250 HTG/);
    fireEvent.click(hbChip);

    // A warning sign: fever with rash (measles?) is reported immediately.
    fireEvent.click(screen.getByLabelText("Lafyèv ak bouton sou po"));

    fireEvent.click(screen.getByRole("button", { name: "Anrejistre epi fini vizit la" }));
    // Malaria is notifiable and the sign was ticked: the protocol screen comes first.
    await screen.findByRole("heading", { name: "Maladi pou deklare" }, { timeout: 5000 });
    const malariaCase = (await screen.findByText(/Malarya \(B54\)/)).closest("section")!;
    const rashCase = screen.getByText("Lafyèv ak bouton sou po", { selector: "strong" }).closest("section")!;
    expect(within(rashCase).getByText("Deklare touswit")).toBeTruthy();
    expect(within(rashCase).getByText(/Prekosyon lè/)).toBeTruthy();
    expect(within(malariaCase).getByText(/moustikè/)).toBeTruthy();
    fireEvent.click(within(malariaCase).getByLabelText("Echantiyon pran"));
    fireEvent.click(within(malariaCase).getByRole("button", { name: "Deklare ka a" }));
    await waitFor(() => expect(screen.queryByText(/Malarya \(B54\)/)).toBeNull(), { timeout: 5000 });
    // The rash case is left for later: it stays on the alert ladder.
    fireEvent.click(screen.getByRole("button", { name: /^Pita/ }));
    // Then the prescription to print for the patient.
    await screen.findByRole("heading", { name: "Òdonans" }, { timeout: 5000 });
    const printed = await waitFor(() => {
      const el = document.querySelector(".rx-print");
      if (!el) throw new Error("prescription not shown yet");
      return el.textContent!;
    });
    expect(printed).toMatch(/Jan Batis Pyè/);
    expect(printed).toMatch(/Amoksisilin 500 mg.*2 fwa pa jou · 5 jou · 10 inite/);
    expect(printed).toMatch(/Parasetamòl 500 mg.*3 fwa pa jou · 3 jou · 9 inite/);
    expect(printed).toMatch(/Vitamin C — achte deyò/);
    expect(printed).toMatch(/Doktè Demo/);

    // The patient page shows the allergy and the consultation.
    act(() => {
      window.location.hash = `#/patient/${deskPatientId}`;
    });
    await screen.findByText(/ALÈJI: Penisilin/, {}, { timeout: 5000 });
    await screen.findByText("TDR malarya, Parasetamòl");
    expect(screen.getAllByText(/B54 · Malarya/).length).toBeGreaterThan(0);
    expect(document.querySelectorAll(".panel .plain-list li").length).toBeGreaterThan(0);
    await screen.findByText("Achte deyò");
    // The doctor cancels the haemoglobin test: its bill line is cancelled too.
    const labPanel = await waitFor(() => {
      const el = document.querySelector(".lab-panel");
      if (!el?.textContent?.includes("Emoglobin")) throw new Error("lab panel not ready");
      return el as HTMLElement;
    });
    expect(labPanel.textContent).toMatch(/Sik nan san/);
    fireEvent.click(within(within(labPanel).getByText("Emoglobin").closest("li") as HTMLElement).getByRole("button", { name: "Anile egzamen an" }));
    const whyLab = await screen.findByRole("dialog");
    typeInto(within(whyLab).getByLabelText(/Poukisa w ap anile l/), "Pa nesesè ankò");
    fireEvent.click(within(whyLab).getByRole("button", { name: /Anile egzamen an|Konfime/ }));
    await waitFor(() => expect(within(document.querySelector(".lab-panel") as HTMLElement).getByText("Emoglobin").closest("li")!.textContent).toMatch(/Anile/));

    // ---- Pharmacy: gives what was prescribed, from stock --------------------------------------
    act(() => {
      window.location.hash = "#/ward";
    });
    fireEvent.click(await screen.findByRole("button", { name: "Fèmen" }));
    fireEvent.click(await screen.findByRole("radio", { name: /Famasi Demo/ }, { timeout: 10_000 }));
    for (const d of "333333") fireEvent.click(screen.getByRole("button", { name: d }));
    fireEvent.click(screen.getByRole("button", { name: "Louvri" }));
    await screen.findByRole("heading", { name: "Famasi" }, { timeout: 10_000 });
    const rxRow = await waitFor(
      () => {
        const a = document.querySelector(`.queue-row a[href="#/pharmacy/${deskPatientId}"]`);
        if (!a) throw new Error("not in the pharmacy list yet");
        return a as HTMLAnchorElement;
      },
      { timeout: 5000 },
    );
    expect(rxRow.textContent).toMatch(/Amoksisilin 500 mg, Parasetamòl 500 mg|Parasetamòl 500 mg, Amoksisilin 500 mg/);
    act(() => {
      window.location.hash = `#/pharmacy/${deskPatientId}`;
    });
    await screen.findByText(/ALÈJI: Penisilin/, {}, { timeout: 5000 });
    await screen.findByText(/Alèji a se gratèl sèlman/);
    for (const drug of ["Parasetamòl 500 mg", "Amoksisilin 500 mg"]) {
      const card = (await screen.findByText(drug, { selector: ".panel strong" })).closest("section")!;
      fireEvent.click(within(card).getByRole("button", { name: "Bay" }));
      await screen.findByText(new RegExp(`bay: ${drug}`), {}, { timeout: 5000 });
    }
    await screen.findByText("Tout bagay deja bay.", {}, { timeout: 5000 });
    act(() => {
      window.location.hash = "#/pharmacy";
    });
    await screen.findByRole("heading", { name: "Famasi" });
    await waitFor(() => expect(document.querySelector(`.queue-row a[href="#/pharmacy/${deskPatientId}"]`)).toBeNull());

    // ---- Focal point: the undeclared immediate case is waiting -------------------------------
    await waitFor(
      () => {
        if (!screen.queryByRole("radio", { name: /Pwen Fokal Demo/ })) {
          const b = screen.queryByRole("button", { name: "Fèmen" });
          if (b) fireEvent.click(b);
        }
        expect(screen.queryByRole("radio", { name: /Pwen Fokal Demo/ })).toBeTruthy();
      },
      { timeout: 10_000 },
    );
    fireEvent.click(screen.getByRole("radio", { name: /Pwen Fokal Demo/ }));
    for (const d of "666666") fireEvent.click(screen.getByRole("button", { name: d }));
    fireEvent.click(screen.getByRole("button", { name: "Louvri" }));
    await screen.findByRole("heading", { name: "Siveyans" }, { timeout: 10_000 });
    // Several runs against one server can leave older cases: open this patient's from the patient page.
    await waitFor(() => expect([...document.querySelectorAll(".queue-row a")].some((x) => x.textContent?.includes("Lafyèv ak bouton sou po") && x.textContent.includes("Pou avèti MSPP"))).toBe(true), { timeout: 5000 });
    act(() => {
      window.location.hash = `#/patient/${deskPatientId}`;
    });
    const casesPanel = await waitFor(() => {
      const el = document.querySelector(".surv-panel");
      if (!el) throw new Error("no cases panel yet");
      return el as HTMLElement;
    });
    expect(within(casesPanel).getByText("Malarya (B54)").closest("a")!.textContent).toMatch(/Deklare/);
    const caseLink = within(casesPanel).getByText("Lafyèv ak bouton sou po").closest("a")!;
    expect(caseLink.textContent).toMatch(/Doktè dwe deklare/);
    expect(caseLink.textContent).toMatch(/Pou avèti MSPP/);
    act(() => {
      window.location.hash = caseLink.getAttribute("href")!;
    });
    await screen.findByText(/Poko deklare/, {}, { timeout: 5000 });
    const declare = screen.getByRole("heading", { name: "Deklare ka a" }).closest("section")!;
    fireEvent.click(within(declare).getByLabelText("Pasyan an izole"));
    fireEvent.click(within(declare).getByRole("button", { name: "Deklare ka a" }));
    await waitFor(() => expect(screen.queryByText(/Poko deklare/)).toBeNull(), { timeout: 5000 });
    fireEvent.click(screen.getByRole("button", { name: "MSPP okouran" }));
    typeInto(screen.getByLabelText(/Kijan, e kilès nan MSPP/), "Rele DSO Sant, Mme Joseph");
    fireEvent.click(screen.getByRole("button", { name: "Anrejistre" }));
    await waitFor(() => expect(screen.queryByText(/fòk MSPP okouran/)).toBeNull(), { timeout: 5000 });
    expect(screen.getByText("Rele DSO Sant, Mme Joseph")).toBeTruthy();
    act(() => {
      window.location.hash = "#/surveillance";
    });
    act(() => {
      window.location.hash = `#/patient/${deskPatientId}`;
    });
    await waitFor(() => expect(document.querySelector(".surv-panel")?.textContent).not.toMatch(/dwe deklare|avèti MSPP/), { timeout: 5000 });

    // ---- Lab: the urgent glucose first; a critical value is flagged ---------------------------
    act(() => {
      window.location.hash = "#/surveillance";
    });
    await waitFor(
      () => {
        if (!screen.queryByRole("radio", { name: /Laboratwa Demo/ })) {
          const b = screen.queryByRole("button", { name: "Fèmen" });
          if (b) fireEvent.click(b);
        }
        expect(screen.queryByRole("radio", { name: /Laboratwa Demo/ })).toBeTruthy();
      },
      { timeout: 10_000 },
    );
    fireEvent.click(screen.getByRole("radio", { name: /Laboratwa Demo/ }));
    for (const d of "777777") fireEvent.click(screen.getByRole("button", { name: d }));
    fireEvent.click(screen.getByRole("button", { name: "Louvri" }));
    await screen.findByRole("heading", { name: "Laboratwa" }, { timeout: 10_000 });
    const labListRow = await waitFor(() => {
      const a = document.querySelector(`.queue-row a[href="#/lab/${deskPatientId}"]`);
      if (!a) throw new Error("not on the lab list yet");
      return a as HTMLAnchorElement;
    });
    expect(labListRow.textContent).toMatch(/Sik nan san/);
    expect(labListRow.textContent).not.toMatch(/Emoglobin/); // cancelled
    expect(labListRow.textContent).toMatch(/Ijan/);
    act(() => {
      window.location.hash = `#/lab/${deskPatientId}`;
    });
    const glucose = (await screen.findByText("Sik nan san", { selector: ".panel strong" }, { timeout: 5000 })).closest("section")!;
    fireEvent.click(within(glucose).getByRole("button", { name: "Echantiyon pran" }));
    await waitFor(() => expect(within((screen.getByText("Sik nan san", { selector: ".panel strong" })).closest("section")!).queryByRole("button", { name: "Echantiyon pran" })).toBeNull());
    const glucose2 = screen.getByText("Sik nan san", { selector: ".panel strong" }).closest("section")!;
    expect(within(glucose2).getByText(/Nòmal: 70–140 mg\/dL/)).toBeTruthy();
    typeInto(within(glucose2).getByLabelText(/^Rezilta \(mg\/dL\)/), "450");
    expect(within(glucose2).getByText("KRITIK wo")).toBeTruthy();
    fireEvent.click(within(glucose2).getByRole("button", { name: "Anrejistre rezilta a" }));
    await screen.findByText(/Rezilta KRITIK pou Sik nan san: rele doktè a kounye a/, {}, { timeout: 5000 });
    const group = screen.getByText("Gwoup san", { selector: ".panel strong" }).closest("section")!;
    fireEvent.click(within(group).getByRole("radio", { name: "O+" }));
    fireEvent.click(within(group).getByRole("button", { name: "Anrejistre rezilta a" }));
    await screen.findByText("Pa gen egzamen k ap tann pou pasyan sa a.", {}, { timeout: 5000 });
    const recent = screen.getByRole("heading", { name: "Rezilta 3 dènye jou yo" }).closest("section")!;
    expect(recent.textContent).toMatch(/Sik nan san450 mg\/dLKRITIK wo/);
    expect(recent.textContent).toMatch(/Gwoup sanO\+/);

    // ---- Cash desk: the consultation was billed at check-in ---------------------------------
    act(() => {
      window.location.hash = "#/ward";
    });
    // A sync can redraw the screen under the tap; tap again until the lock screen shows.
    await waitFor(
      () => {
        if (!screen.queryByRole("radio", { name: /Kesye Demo/ })) {
          const b = screen.queryByRole("button", { name: "Fèmen" });
          if (b) fireEvent.click(b);
        }
        expect(screen.queryByRole("radio", { name: /Kesye Demo/ })).toBeTruthy();
      },
      { timeout: 10_000 },
    );
    fireEvent.click(await screen.findByRole("radio", { name: /Kesye Demo/ }, { timeout: 10_000 }));
    for (const d of "555555") fireEvent.click(screen.getByRole("button", { name: d }));
    fireEvent.click(screen.getByRole("button", { name: "Louvri" }));
    await screen.findByRole("heading", { name: "Pasyan ki dwe" }, { timeout: 10_000 });
    act(() => {
      window.location.hash = `#/patient/${deskPatientId}/bill`;
    });
    await screen.findByText("Konsiltasyon jeneral", {}, { timeout: 5000 });
    const totals = () => document.querySelector(".bill-totals .grand")?.textContent ?? "";
    expect(totals()).toMatch(/Rès pou peye.*500 HTG/);

    // Add a lab test from the price list, then cancel it with a reason.
    fireEvent.click(screen.getByRole("button", { name: "+ Ajoute yon liy" }));
    const add = await screen.findByRole("dialog", { name: "Ajoute yon liy" });
    typeInto(within(add).getByLabelText("Chèche nan lis pri yo"), "malarya");
    fireEvent.click(within(add).getByRole("button", { name: /Tès malarya rapid/ }));
    fireEvent.click(within(add).getByRole("button", { name: /Ajoute yon liy · 200 HTG/ }));
    await waitFor(() => expect(totals()).toMatch(/700 HTG/));
    const labRow = screen.getByText("Tès malarya rapid").closest("tr")!;
    fireEvent.click(within(labRow).getByRole("button", { name: "Anile liy lan" }));
    const why = await screen.findByRole("dialog", { name: "Anile liy lan" });
    typeInto(within(why).getByLabelText(/Poukisa w ap anile/), "Tès la pa fèt");
    fireEvent.click(within(why).getByRole("button", { name: "Anile liy lan" }));
    await waitFor(() => expect(totals()).toMatch(/500 HTG/));
    expect(screen.getByText(/anile: Tès la pa fèt/)).toBeTruthy();

    // Pay by MonCash: the transaction number is required.
    fireEvent.click(screen.getByRole("radio", { name: "MonCash" }));
    const pay = screen.getByRole("button", { name: /Resevwa lajan · 500 HTG/ }) as HTMLButtonElement;
    expect(pay.disabled).toBe(true);
    typeInto(field(/Nimewo tranzaksyon/), "MC-48213377");
    fireEvent.click(pay);
    await screen.findByRole("button", { name: "Enprime" }, { timeout: 5000 });
    const receipt = document.querySelector(".receipt")!;
    expect(receipt.textContent).toMatch(/MonCash · MC-48213377/);
    await waitFor(() => expect(receipt.textContent).toMatch(/Rès apre peman sa a0 HTG/));
    expect(receipt.textContent).toMatch(/R-[0-9A-F]{6}-00001/);

    // ---- End of day: MonCash recorded, no cash in the drawer: exact ---------------------------
    act(() => {
      window.location.hash = "#/cashier/close";
    });
    await screen.findByText("Sa Swen anrejistre", {}, { timeout: 5000 });
    expect(document.querySelector(".money-grid")?.textContent).toMatch(/MonCash500 HTG/);
    typeInto(field(/Kach ou konte/), "0");
    expect(screen.getByText(/Diferans: Egzak/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Fèmen epi anrejistre" }));
    await screen.findByText(/Kès la fèmen/);

    // ---- Inpatient: admit, round with an "as needed" medicine, chart a dose, nursing note -------
    const switchTo = async (name: RegExp, pin: string, from = "#/queue") => {
      act(() => {
        window.location.hash = from;
      });
      await waitFor(
        () => {
          if (!screen.queryByRole("radio", { name })) {
            const b = screen.queryByRole("button", { name: "Fèmen" });
            if (b) fireEvent.click(b);
          }
          expect(screen.queryByRole("radio", { name })).toBeTruthy();
        },
        { timeout: 10_000 },
      );
      fireEvent.click(screen.getByRole("radio", { name }));
      for (const d of pin) fireEvent.click(screen.getByRole("button", { name: d }));
      fireEvent.click(screen.getByRole("button", { name: "Louvri" }));
      await waitFor(() => expect(screen.queryByRole("button", { name: "Louvri" })).toBeNull(), { timeout: 10_000 });
    };
    await switchTo(/Doktè Demo/, "222222", "#/cashier");
    act(() => {
      window.location.hash = `#/patient/${deskPatientId}/admit`;
    });
    await screen.findByRole("heading", { name: "Entènman" }, { timeout: 5000 });
    // The reason is filled from the active diagnoses.
    await waitFor(() => expect((screen.getByLabelText("Rezon entènman") as HTMLTextAreaElement).value).toMatch(/Malarya/));
    typeInto(screen.getByLabelText("Sal"), "Medsin");
    typeInto(screen.getByLabelText(/^Kabann/), "4");
    fireEvent.click(screen.getByRole("button", { name: "Entène" }));
    await screen.findByText(/Fèy medikaman/, {}, { timeout: 5000 });
    expect(document.querySelector(".topbar")?.textContent).toMatch(/Medsin · kabann 4 · jou 1/);

    const round = screen.getByRole("heading", { name: "Vizit doktè" }).closest("section")!;
    typeInto(within(round).getByLabelText("Kijan pasyan an ye (evolisyon)"), "Lafyèv ap bese, ap manje");
    typeInto(within(round).getByLabelText("Plan"), "Kontinye tretman, siveye sik");
    typeInto(within(round).getByLabelText("Medikaman (tape 2 lèt)"), "Parasetam");
    fireEvent.click(await within(round).findByRole("button", { name: /Parasetamòl 500 mg/ }));
    fireEvent.change(within(round).getByLabelText("Konbyen fwa"), { target: { value: "prn" } });
    fireEvent.click(within(round).getByRole("button", { name: "Mete l nan preskripsyon an" }));
    fireEvent.click(within(round).getByRole("button", { name: "Anrejistre vizit la" }));
    await screen.findByText("Lafyèv ap bese, ap manje", {}, { timeout: 5000 });

    const chart = document.querySelector(".med-chart") as HTMLElement;
    // Two Paracetamol lines: 3 times a day from the consultation, and the new "as needed" one.
    const prnRow = await waitFor(() => {
      const li = [...chart.querySelectorAll("li.mar-row")].find((x) => x.textContent?.includes("Parasetamòl 500 mg") && x.textContent.includes("lè l nesesè"));
      if (!li) throw new Error("no as-needed row yet");
      return li as HTMLElement;
    });
    fireEvent.click(within(prnRow).getByRole("button", { name: /Bay kounye a/ }));
    const dose = await screen.findByRole("dialog");
    fireEvent.click(within(dose).getByRole("button", { name: "Anrejistre" }));
    await waitFor(() => expect((document.querySelector(".med-chart") as HTMLElement).textContent).toMatch(/Bay jodi a: \d\d:\d\d \(Bay\)/), { timeout: 5000 });

    // The nurse writes a note; the handover sheet shows the patient.
    await switchTo(/Enfimyè Demo/, PIN);
    act(() => {
      window.location.hash = `#/patient/${deskPatientId}`;
    });
    fireEvent.click(await screen.findByRole("link", { name: /Dosye entènman · Medsin · kabann 4/ }, { timeout: 5000 }));
    const nursing = (await screen.findByRole("heading", { name: "Nòt enfimyè yo" }, { timeout: 5000 })).closest("section")!;
    expect(screen.queryByRole("heading", { name: "Vizit doktè" })).toBeNull(); // rounds are for doctors
    expect(screen.queryByRole("link", { name: "Bay egzeyat" })).toBeNull();
    typeInto(within(nursing).getByLabelText(/^Nòt enfimyè/), "Pran tanperati chak 4 è, li bwè dlo byen");
    fireEvent.click(within(nursing).getByRole("button", { name: "Anrejistre nòt la" }));
    await screen.findByText("Pran tanperati chak 4 è, li bwè dlo byen", {}, { timeout: 5000 });
    act(() => {
      window.location.hash = "#/handover?ward=Medsin";
    });
    const handoverRow = await waitFor(() => {
      const row = [...document.querySelectorAll("table.handover tbody tr")].find((r) => r.textContent?.includes("Jan Batis Pyè") && r.textContent.includes("Pran tanperati"));
      if (!row) throw new Error("not on the handover yet");
      return row as HTMLElement;
    });
    expect(handoverRow.textContent).toMatch(/^4/);

    // ---- The doctor refers the patient: letter with QR code, then the counter-referral -------
    await switchTo(/Doktè Demo/, "222222");
    act(() => {
      window.location.hash = `#/patient/${deskPatientId}`;
    });
    fireEvent.click(await screen.findByRole("link", { name: /Dosye entènman/ }, { timeout: 5000 }));
    fireEvent.click(await screen.findByRole("link", { name: "Bay egzeyat" }, { timeout: 5000 }));
    fireEvent.click(await screen.findByRole("radio", { name: "Refere" }));
    const referBtn = screen.getByRole("button", { name: "Anrejistre epi enprime referans lan" }) as HTMLButtonElement;
    expect(referBtn.disabled).toBe(true); // a referral needs a destination
    typeInto(screen.getByLabelText("Refere bay"), "Lopital Inivèsite Deta (HUEH)");
    typeInto(screen.getByLabelText("Rezon referans"), "Bezwen transfizyon, pa gen san isit");
    fireEvent.click(screen.getByRole("radio", { name: "Ijan" }));
    await waitFor(() => expect((screen.getByLabelText("Medikaman pou l pran") as HTMLTextAreaElement).value).toMatch(/Parasetamòl 500 mg/));
    fireEvent.click(referBtn);
    const letter = await waitFor(() => {
      const el = document.querySelector(".stay-print");
      if (!el?.querySelector("img")) throw new Error("letter not ready");
      return el as HTMLElement;
    }, { timeout: 5000 });
    expect(letter.textContent).toMatch(/Fich referans/);
    expect(letter.textContent).toMatch(/Refere bay: Lopital Inivèsite Deta \(HUEH\)/);
    expect(letter.textContent).toMatch(/Bezwen transfizyon/);
    await waitFor(() => expect(letter.textContent).toMatch(/Sik nan san: 450 mg\/dL \(!\)/), { timeout: 5000 });
    expect(letter.textContent).toMatch(/Kont-referans/);
    typeInto(screen.getByLabelText("Sa lòt enstitisyon an ekri"), "Transfize 2 inite, retounen lakay");
    fireEvent.click(screen.getByRole("button", { name: "Anrejistre" }));
    await screen.findByText("Transfize 2 inite, retounen lakay", { selector: "p" }, { timeout: 5000 });
    act(() => {
      window.location.hash = `#/patient/${deskPatientId}`;
    });
    await screen.findByText("Kont-referans resevwa", {}, { timeout: 5000 });
    expect(screen.queryByRole("link", { name: /Dosye entènman/ })).toBeNull();

    // ---- Medico-legal case and custody for the ward patient (Rose) ------------------------------
    act(() => {
      window.location.hash = `#/patient/${patientId}`;
    });
    await screen.findByRole("heading", { name: "Rose Toussaint" }, { timeout: 5000 });
    fireEvent.click(await screen.findByRole("button", { name: "Ka medikolegal" }, { timeout: 5000 }));
    await screen.findByRole("heading", { name: "Ka medikolegal" }, { timeout: 5000 });
    fireEvent.change(screen.getAllByLabelText("Kalite", { selector: "select" })[0]!, { target: { value: "gunshot" } });
    typeInto(screen.getByLabelText(/^Sa k pase/), "Li di yon bal frape l nan janm goch li Delmas 33, 8è diswa");
    typeInto(screen.getByLabelText(/^Jou enkapasite total/), "21");
    fireEvent.click(screen.getAllByRole("button", { name: "Anrejistre" })[0]!);
    await waitFor(() => expect((screen.getByLabelText(/^Jou enkapasite total/) as HTMLInputElement).value).toBe("21"));
    fireEvent.change(screen.getByLabelText("Ki kote"), { target: { value: "left_leg" } });
    fireEvent.change(screen.getAllByLabelText("Kalite", { selector: "select" })[1]!, { target: { value: "gunshot_entry" } });
    typeInto(screen.getByLabelText("Gwosè (cm)"), "1");
    fireEvent.click(screen.getByRole("button", { name: "Ajoute blesi a" }));
    await screen.findByText(/Janm goch — Kote bal antre · 1 cm/, {}, { timeout: 5000 });
    expect(document.querySelectorAll(".body-map circle[fill]").length).toBe(1);
    const collect = screen.getByText("Prèv ranmase", { selector: "summary" }).closest("details")!;
    fireEvent.click(within(collect).getByText("Prèv ranmase"));
    typeInto(within(collect).getByLabelText("Objè"), "Bal");
    typeInto(within(collect).getByLabelText("Nimewo sele"), "S-001");
    fireEvent.click(within(collect).getByRole("button", { name: "Anrejistre" }));
    await screen.findByText("Nan lopital la", {}, { timeout: 5000 });
    const hand = screen.getByText("Prèv remèt", { selector: "summary" }).closest("details")!;
    fireEvent.click(within(hand).getByText("Prèv remèt"));
    typeInto(within(hand).getByLabelText("Objè"), "Bal");
    typeInto(within(hand).getByLabelText("Non"), "Ofisye Pòl");
    typeInto(within(hand).getByLabelText(/Nimewo idantite/), "PNH-55");
    fireEvent.click(within(hand).getByRole("button", { name: "Anrejistre" }));
    await screen.findByText("Nan men Ofisye Pòl", {}, { timeout: 5000 });

    act(() => {
      window.location.hash = `#/patient/${patientId}`;
    });
    await screen.findByText(/MEDIKOLEGAL · dosye restriksyon/, {}, { timeout: 5000 });
    fireEvent.click(screen.getByRole("button", { name: "Pasyan anba gad" }));
    await screen.findByRole("heading", { name: "Pasyan anba gad" }, { timeout: 5000 });
    typeInto(screen.getByLabelText("Otorite"), "PNH Delmas");
    typeInto(screen.getAllByLabelText("Ajan eskòt")[0]!, "Ajan Jozef");
    fireEvent.click(screen.getByLabelText("Mare"));
    expect(screen.getByText(/omwen chak 2 è/)).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Anrejistre" })[0]!);
    await screen.findByRole("button", { name: "Anrejistre chèk la" }, { timeout: 5000 });
    fireEvent.click(screen.getByRole("button", { name: "Anrejistre chèk la" }));
    await screen.findByText(/Dènye chèk:/, {}, { timeout: 5000 });

    // Reception sees that a restricted file exists, nothing more.
    await switchTo(/Resepsyon Demo/, "444444");
    act(() => {
      window.location.hash = `#/patient/${patientId}`;
    });
    await screen.findByText(/detay klinik yo kache pou wòl ou/, {}, { timeout: 5000 });
    expect(screen.queryByText(/Kout bal|Kote bal antre/)).toBeNull();
    expect((await screen.findByText(/ANBA GAD · PNH Delmas/, {}, { timeout: 5000 })).closest("a")!.getAttribute("href")).toBeNull();

    // ---- Reception books an appointment for tomorrow --------------------------------------------
    act(() => {
      window.location.hash = `#/patient/${deskPatientId}`;
    });
    await screen.findByRole("heading", { name: "Jan Batis Pyè" }, { timeout: 5000 });
    fireEvent.click(await screen.findByRole("link", { name: "Pran randevou" }, { timeout: 5000 }));
    const tomorrow = await waitFor(() => {
      const el = screen.getByLabelText("Jou") as HTMLInputElement;
      if (!el.value) throw new Error("no default day");
      return el.value;
    });
    fireEvent.change(screen.getByLabelText("Lè"), { target: { value: "10:30" } });
    typeInto(screen.getByLabelText(/^Nòt \(rezon/), "Retire rezilta");
    // The services come from the price list.
    await waitFor(() => expect(screen.getByLabelText("Sèvis").tagName).toBe("SELECT"));
    fireEvent.click(screen.getByRole("button", { name: "Fikse randevou a" }));
    const apptRow = await waitFor(() => {
      const li = document.querySelector(`.queue-row a[href="#/patient/${deskPatientId}"]`)?.closest(".queue-row");
      if (!li) throw new Error("not on the day list yet");
      return li as HTMLElement;
    }, { timeout: 5000 });
    expect((screen.getByLabelText("Jou") as HTMLInputElement).value).toBe(tomorrow);
    expect(apptRow.textContent).toMatch(/10:30/);
    expect(apptRow.textContent).toMatch(/Randevou/);
    expect(within(apptRow).queryByRole("button", { name: "Li rive" })).toBeNull(); // not before the day
    fireEvent.click(within(apptRow).getByRole("button", { name: "Anile" }));
    await waitFor(() => expect(document.querySelector(`.queue-row a[href="#/patient/${deskPatientId}"]`)?.closest(".queue-row")?.textContent).toMatch(/Anile$/), { timeout: 5000 });

    // ---- Insurance: reception records it; a visit today is split between insurer and patient ----
    act(() => {
      window.location.hash = `#/patient/${deskPatientId}`;
    });
    await screen.findByRole("heading", { name: "Jan Batis Pyè" }, { timeout: 5000 });
    const insPanel = await waitFor(() => {
      const el = document.querySelector(".ins-panel");
      if (!el) throw new Error("no insurance panel yet");
      return el as HTMLElement;
    });
    fireEvent.click(within(insPanel).getByRole("button", { name: "Ajoute asirans" }));
    await waitFor(() => expect((within(insPanel).getByLabelText("Asirè") as HTMLSelectElement).selectedOptions[0]?.textContent).toMatch(/Asirans Demo \(80 %\)/));
    typeInto(within(insPanel).getByLabelText("Nimewo asire"), "AD-778");
    fireEvent.click(within(insPanel).getByRole("button", { name: "Anrejistre" }));
    await waitFor(() => expect(document.querySelector(".ins-panel")?.textContent).toMatch(/Asirans Demo · 80 %.*AD-778/), { timeout: 5000 });
    fireEvent.click(screen.getByRole("link", { name: "Pran randevou" }));
    const todayIso = await waitFor(() => {
      const el = screen.getByLabelText("Jou") as HTMLInputElement;
      if (!el.value) throw new Error("no day yet");
      return (el.min as string) || el.value;
    });
    fireEvent.change(screen.getByLabelText("Jou"), { target: { value: todayIso } });
    fireEvent.change(screen.getByLabelText("Lè"), { target: { value: "00:15" } });
    await waitFor(() => expect(screen.getByLabelText("Sèvis").tagName).toBe("SELECT"));
    fireEvent.change(screen.getByLabelText("Sèvis"), { target: { value: "Konsiltasyon jeneral" } });
    fireEvent.click(screen.getByRole("button", { name: "Fikse randevou a" }));
    const todayRow = await waitFor(() => {
      const row = [...document.querySelectorAll(`.queue-row a[href="#/patient/${deskPatientId}"]`)].map((a) => a.closest(".queue-row") as HTMLElement).find((r) => /Randevou$/.test(r.querySelector(".queue-main")?.textContent ?? ""));
      if (!row) throw new Error("today's appointment not listed yet");
      return row;
    }, { timeout: 5000 });
    fireEvent.click(within(todayRow).getByRole("button", { name: "Li rive" }));
    await waitFor(() => expect(within(todayRow).queryByRole("button", { name: "Li rive" })).toBeNull(), { timeout: 5000 });
    act(() => {
      window.location.hash = `#/patient/${deskPatientId}/bill`;
    });
    await screen.findByText(/Asire: Asirans Demo · AD-778 · peye 80 %/, {}, { timeout: 5000 });
    await screen.findByText("asirans 400 HTG", {}, { timeout: 5000 });
    const insTotals = document.querySelector(".bill-totals") as HTMLElement;
    expect(insTotals.textContent).toMatch(/Asirans peye400 HTG/);

    // ---- Death: not natural, so the body is held until the authorities clear it -----------------
    await switchTo(/Doktè Demo/, "222222");
    act(() => {
      window.location.hash = `#/patient/${patientId}`;
    });
    await screen.findByRole("heading", { name: "Rose Toussaint" }, { timeout: 5000 });
    fireEvent.click(await screen.findByRole("link", { name: "Deklare desè" }, { timeout: 5000 }));
    typeInto(await screen.findByLabelText("(a) Kòz dirèk"), "Choc emorajik");
    typeInto(screen.getByLabelText("(c) Kòz premye"), "Blese bal");
    fireEvent.change(screen.getByLabelText("Kijan desè a rive"), { target: { value: "homicide" } });
    expect(screen.getByText(/kò a ap rete jiskaske otorite yo bay otorizasyon/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Konfime desè a" }));
    await screen.findAllByText(/Kò a kenbe/, {}, { timeout: 5000 });
    const stepOpen = (title: string) => {
      const d = screen.getByText(title, { selector: "summary" }).closest("details")!;
      fireEvent.click(within(d).getByText(title));
      return d as HTMLElement;
    };
    let st = stepOpen("Fanmi avèti");
    typeInto(within(st).getByLabelText("Non"), "Mari Toussaint");
    typeInto(within(st).getByLabelText("Relasyon ak moun ki mouri a"), "Sè");
    fireEvent.click(within(st).getByRole("button", { name: "Anrejistre" }));
    await waitFor(() => expect(screen.queryByText("Fanmi avèti", { selector: "summary" })).toBeNull(), { timeout: 5000 });
    st = stepOpen("Kò a ale nan mòg");
    typeInto(within(st).getByLabelText(/Kote nan mòg la/), "Tiwa 2");
    fireEvent.click(within(st).getByRole("button", { name: "Anrejistre" }));
    await screen.findByText(/Nan mòg la · Tiwa 2/, {}, { timeout: 5000 });
    st = stepOpen("Kò a remèt");
    expect((within(st).getByRole("button", { name: "Remèt kò a" }) as HTMLButtonElement).disabled).toBe(true);
    st = stepOpen("Otorizasyon otorite");
    typeInto(within(st).getByLabelText("Otorite"), "Juj de pè Delmas");
    typeInto(within(st).getByLabelText(/Referans/), "PV-88");
    fireEvent.click(within(st).getByRole("button", { name: "Anrejistre" }));
    await waitFor(() => expect(screen.queryByText(/Kò a kenbe/)).toBeNull(), { timeout: 5000 });
    st = screen.getByText("Kò a remèt", { selector: "summary" }).closest("details")! as HTMLElement;
    typeInto(within(st).getByLabelText("Non"), "Mari Toussaint");
    typeInto(within(st).getByLabelText("Relasyon ak moun ki mouri a"), "Sè");
    typeInto(within(st).getByLabelText(/Nimewo idantite/), "CIN 001-222");
    fireEvent.click(within(st).getByRole("button", { name: "Remèt kò a" }));
    await screen.findByText(/^Remèt · Tiwa 2$/, {}, { timeout: 5000 });
    expect([...document.querySelectorAll(".timeline li strong")].map((x) => x.textContent)).toEqual(["Fanmi avèti", "Kò a ale nan mòg", "Otorizasyon otorite", "Kò a remèt"]);
    fireEvent.click(screen.getByRole("link", { name: "Sètifika desè" }));
    const cert = await waitFor(() => {
      const el = document.querySelector(".stay-print");
      if (!el?.textContent?.includes("Choc emorajik")) throw new Error("certificate not ready");
      return el as HTMLElement;
    });
    expect(cert.textContent).toMatch(/SÈTIFIKA MEDIKAL DESÈ/);
    expect(cert.textContent).toMatch(/N° DC-\d{4}-[0-9A-F]{6}/);
    expect(cert.textContent).toMatch(/Asasina/);
    act(() => {
      window.location.hash = `#/patient/${patientId}`;
    });
    await screen.findByText(/^MOURI · /, {}, { timeout: 5000 });

    // Everything reaches the server.
    act(() => {
      window.location.hash = "#/settings";
    });
    fireEvent.click(await screen.findByRole("button", { name: "Senkronize kounye a" }));
    await waitFor(() => expect(screen.getAllByText("Tout bagay anrejistre sou sèvè a").length).toBeGreaterThan(0), { timeout: 15_000 });
  });
});
