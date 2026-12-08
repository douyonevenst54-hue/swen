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
    const before = Number(firstItem.querySelector(".item-qty strong")!.textContent);
    fireEvent.click(firstItem);
    act(() => {
      window.location.hash = firstItem.getAttribute("href")!;
    });
    await screen.findByText(/^Pran nan lo|Kantite/, {}, { timeout: 5000 });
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

    fireEvent.click(screen.getByRole("button", { name: "Anrejistre epi fini vizit la" }));
    // Saving with prescriptions shows the prescription to print for the patient.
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

    // Everything reaches the server.
    act(() => {
      window.location.hash = "#/settings";
    });
    fireEvent.click(await screen.findByRole("button", { name: "Senkronize kounye a" }));
    await waitFor(() => expect(screen.getAllByText("Tout bagay anrejistre sou sèvè a").length).toBeGreaterThan(0), { timeout: 15_000 });
  });
});
