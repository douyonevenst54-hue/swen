# Progress

## 2026-12-07: Audit, TODO.md, and the Next.js security upgrade

**Audit.** I read the README, `docs/`, the workspace manifests, the server API routes, the auth code, the server actions, and the test setup, then ran the root scripts on a clean `npm ci`:

| Command | Before | After |
|---|---|---|
| `npm run typecheck` | pass | pass |
| `npm test` | pass: core 110 tests; server's 19 integration tests **skipped** (no `TEST_DATABASE_URL`) | pass: core 110, server 3 new tests (19 still skipped without a DB) |
| `npm run build` | **fail**: `next build` stops with `SecurityFatalError` on next@16.4.3 | pass |

The audit findings became the prioritized list in `TODO.md`.

**Done: TODO item 1, upgrade Next.js.**
- `apps/server/package.json`: `next` ^16.4.3 → ^16.4.6. It stays on the same minor version, which is the smallest patched release line. The 16.0.0–16.4.4 range has advisories for cache disclosure, HttpOnly cookie exposure, and response injection.
- `package-lock.json`: regenerated with the pinned `npx npm@11.21.1`. The npm 10.9.9 in this environment stripped the `libc` fields from `@next/swc-*`, which is why it's on TODO.
- New `apps/server/test/dependencies.test.ts`: fails if the installed or declared `next` version drops below 16.4.5.

**Verification.**
- `npm run typecheck`, `npm test`, and `npm run build` all exit 0.
- I also ran the server integration tests against a throwaway local PostgreSQL 16: `prisma migrate deploy`, then `TEST_DATABASE_URL=… npx vitest run` in `apps/server`. Result: 2 files, 22/22 tests pass.
- `prisma migrate diff` (migrations vs `schema.prisma`) found no drift.

**Still open.**
- `npm audit` still reports `cross-spawn` (critical, dev tooling) and `effect` (high, pulled in by the Prisma CLI). Both are on TODO.
- The server integration tests and the field e2e tests don't run in `npm test` without a database or a running server. CI is TODO item 2.

**Questions for the owner.**
- Admin lockout (TODO item 3): after too many failed passwords, should the dashboard lock per client IP only, or also have a global lock? A global lock stops distributed guessing, but anyone could use it to keep the supervisor locked out.
- Is the Vercel deployment already holding real patient data? If yes, deploy this upgrade promptly. No route here opts into the Edge runtime, and Proxy defaults to Node.js in Next 16, so the cookie-exposure advisory likely didn't apply, but the cache-disclosure ones might have.

## 2026-12-08 — Add CI

**What changed.**
- New `.github/workflows/ci.yml`: on pushes to `main` and on every PR, it starts a Postgres 16 service, installs npm 11.21.1 (to match `packageManager`), then runs `npm ci`, `npm run typecheck`, `prisma migrate deploy` (`npm run db:deploy --workspace @swen/server`), `npm test` with `TEST_DATABASE_URL` set, and `npm run build`. All env values in the workflow are throwaway CI placeholders, not real secrets.
- `package.json`: root `npm test` now also runs `@swen/field` (core → field → server).
- `apps/server/test/sync.test.ts`: with no `TEST_DATABASE_URL`, the file now prints a warning when run locally, and fails when `CI` is set, so the 19 integration tests can't be skipped silently in CI.

**Verification** (local, clean `npx npm@11.21.1 ci`, throwaway local PostgreSQL 16, same env as the workflow, `CI=true`):
- `npm run typecheck`: pass.
- `npm run db:deploy --workspace @swen/server`: all 3 migrations applied.
- `npm test`: pass. core 110/110; field 2 passed, 2 skipped; server 22/22 (the 19 integration tests ran).
- `npm run build`: pass (field and server).
- Guard check: `CI=true npx vitest run` in `apps/server` without `TEST_DATABASE_URL` fails with a clear message. Without `CI` it warns and skips.
- There is no lint script in the repo, so CI has no lint step.
- I couldn't run the workflow on GitHub Actions from here. The first PR run is the real test.

**Still open.**
- The field e2e tests (`apps/field/test/e2e.test.ts`, `ui-flow.test.tsx`) still skip. They need a running server, setup codes, and a seeded nurse PIN, so they'd need a separate CI job.
- No linter is configured (no ESLint config, no `lint` script).

**Questions for the owner.**
- Should CI also run the field e2e tests against a seeded server (start `next start`, create setup codes, run the field tests)? It's more setup, and it would depend on the seed script, which is TODO item 5.
- Do you want a linter (ESLint with the Next config) added as a separate TODO item?

## 2026-12-08 — Billing basics (phase 1)

Branch `claude/billing-basics`, built on top of `claude/tender-fermi-57riik` (Next.js upgrade + CI).

**What changed.**
- Price list (dashboard → Faktirasyon): codes, names, categories, prices in gourdes. Consultation lines are the services offered at check-in. Medicines and supplies can carry a unit price.
- Charges come from care: the consultation at check-in (once per visit), and medicines dispensed to a patient (priced items only). The cashier can add a line from the price list or cancel one with a reason.
- Payments: cash, MonCash, NatCash, card, bank transfer, waiver. Mobile money and transfers need the transaction number; waivers need a reason. Receipt numbers come from each tablet's own series (`R-<device>-00001`), so they work offline. Receipts print from the tablet.
- End-of-day cash closing per cashier: Swen's totals per method next to the cash counted, with the difference.
- New role `cashier`. Amounts are shown only to cashier, reception and supervisor. Clinical screens never check payment ("payment never blocks care").
- Records are append-only, like vitals; amounts are integers in centimes. The server re-checks every amount, refuses a cancellation that is not exact or has no reason, and keeps money inside its facility.
- A different staff member unlocking the tablet now starts on their own home screen, not the last person's page.
- Seed: example prices (to replace) and `Kesye Demo` (PIN 555555).

**Verification.** core 115/115; server 27/27 against PostgreSQL (5 new billing tests); field 7/7, including the full UI flow against a running server: check-in charges the consultation, cashier adds and cancels a lab line, takes a MonCash payment, prints the receipt, closes the day; the server rows match.

**Still open.** Insurance (coverage, split bills, claims) is phase 2 and waits on the pilot facility's insurers and claim forms. No QR on receipts yet (needs a QR library in the tablet app).

## 2026-12-08 — Dashboard front desk (roadmap item 1)

**What changed.** New **Liy atant jodi a** page: today's visits by status with triage colour, service, complaint, waiting time and "past target" flags, refreshed every 30 s. **Pasyan**: search across every registered patient (sound-alike names, phone, ID, patient number). Patient page: identity block, visits, bill with charges and payments, "Print health card". **Etikèt QR → Kat sante**: credit-card-size health cards (QR `SWEN:PT:<id>`, name, number, birth, facility) for one patient or everyone registered in the last 1/2/7/30 days. Wristbands are now printed only for patients on a ward.

**Verification.** Typecheck; core and server tests; production build; pages checked in a browser against a local database with test data (queue, search "jean baptiste" → "Jan Batis Pyè", patient page with bill, cards).

## 2026-12-08 — Doctor consultation (roadmap item 2)

**What changed.** Doctors get a **Konsiltasyon** screen (from the queue's "Rele l antre" or the patient page): latest vitals and triage, history (pre-filled with the main complaint), examination, assessment, plan; diagnoses from a 100-code ICD-10 short list searchable in Kreyòl, French or English (or free text), each suspected/confirmed, main, long-term; allergies with severity; previous consultations. "Save and finish" closes the visit. The patient page shows a red allergy panel, the long-term problem list and past consultations to clinical roles only (not reception or cash desk). Allergy check by drug family (penicillins, cephalosporins, sulfonamides, NSAIDs, quinolones, macrolides, tetracyclines, opioids) is ready for prescriptions (item 3).

**Safety.** Notes are encrypted on the tablet like patient names. Records are append-only (corrections and removals are new records; a second removal of the same diagnosis or allergy is refused, also across tablets). The server refuses consultation notes and diagnoses from anyone but doctors and supervisors (`not_allowed`). Diagnoses marked notifiable are flagged for surveillance (item 4).

**To review (clinical lead):** the ICD-10 short list and its Kreyòl wording (`packages/core/src/icd10.ts`), and the drug families (`packages/core/src/clinical.ts`).

**Verification.** core 121 (6 new), server 26 sync tests (2 new: role refusal, removal rules), field: clinical storage test (encryption at rest) and the full UI flow against a running server (doctor calls in, records history, exam, allergy Penisilin severe, diagnosis B54 Malarya, plan, finishes; server rows checked); two-tablet sync test.

**Migration:** `20261208000000_consultation` (new tables only).

## 2026-12-08 — Prescriptions and pharmacy (roadmap item 3)

**What changed.** In the consultation the doctor adds medicines: from the facility's stock (search in Kreyòl or French) or "buy outside" (free text), with dose, route, how often and number of days; the quantity to give is worked out (dose × times a day × days) and can be changed. A medicine in the same family as a recorded allergy (e.g. Amoxicillin with a penicillin allergy) shows a red warning and can only be added with a written reason, which the pharmacy and the dashboard also see. Saving shows the **Òdonans** (prescription) to print for the patient. New **Famasi** screen (home screen for the pharmacy role, also in the supervisor's menu): patients with medicines still to give, oldest first; for each medicine, what is left and what is in usable stock; "Bay" gives it from the lots that expire first (never expired stock), records it against the prescription, and puts priced items on the bill. Partial dispensing is tracked when stock runs short. Doctors can stop a medicine with a reason from the patient page. The dashboard patient page lists prescriptions with given/prescribed quantity and status.

**Safety.** Only doctors and supervisors can create or change prescriptions (server refuses others, `not_allowed`). Stock given only counts toward a prescription when it is a dispense for the same patient and medicine.

**Verification.** core (prescription helpers), server 27 sync tests (prescriptions: role refusal, linking rules), field: dispensing test (earliest-expiry lot first, expired lot untouched, shortfall, bill) and the full UI flow against a running server (doctor prescribes Amoxicillin despite penicillin allergy with a reason, Paracetamol, Vitamin C outside; printed prescription checked; pharmacist gives both; queue empties; server rows checked).

**Migration:** `20261208010000_prescriptions` (new table, one new nullable column on StockMovement).

## 2026-12-08 — Disease surveillance alerts (roadmap item 4)

**What changed.** A **surveillance case** opens automatically when a doctor records a notifiable diagnosis (21 ICD-10 codes: cholera, measles, meningitis, diphtheria, rabies, polio, dengue, malaria, TB, …) or ticks a **warning sign** in the consultation (WHO syndromes: acute watery diarrhoea with dehydration, fever with rash, acute flaccid paralysis, fever with stiff neck, fever with bleeding, animal bite, cough over 2 weeks). Right after saving, the doctor sees a **Maladi pou deklare** screen per case: whether it is reported immediately or weekly, the isolation to apply now (contact, droplet, airborne, enteric, mosquito), and checkboxes for isolated / sample taken / focal point told, then **Deklare ka a**. "Pita" leaves it on the **alert ladder**: doctor first, **focal point after 2 h**, **director after 6 h**. Immediately notifiable cases stay flagged "Pou avèti MSPP" until someone records how and whom MSPP was told. New role **focal** (surveillance focal point; demo "Pwen Fokal Demo", PIN 666666) whose home screen is the case list; doctors also get it in their menu; a red strip on the queue and ward screens shows waiting cases to clinicians. The patient page lists the patient's cases. Dashboard: **Siveyans** page (cases to act on with "record MSPP informed" and "close" for the director, possible outbreaks = 2+ patients with the same immediate disease or 3+ with a weekly one in 7 days, cases per epidemiological week for the last 8 weeks, all cases with notes), a badge in the menu and a red alert bar on every dashboard page while a case has reached the focal point or director, or MSPP is still to be told.

**Safety.** Cases are append-only steps. Server: opening and declaring by clinicians and the focal point; reporting to MSPP and closing only by doctors, supervisors and the focal point (`not_allowed`); a step must belong to an existing case of the same patient. Fixed during testing: warning-sign triggers were upper-cased by the server.

**Waiting for Jhon.** (1) Confirm the disease list, immediate/weekly split and the 2 h / 6 h ladder with MSPP (`packages/core/src/surveillance.ts`). (2) Alerts today are on screens only; sending SMS/WhatsApp/email to the director or MSPP needs a provider account and the numbers to alert.

**Verification.** core (rules, ladder, clusters by person, epi weeks incl. 53-week 2026), server sync test (roles, orphan steps, trigger normalisation), tablet unit test (one case per disease per patient, declaration, reporting roles), full UI flow against a running server (doctor: malaria + fever with rash → protocol screen, declares malaria, leaves the rash case; focal point: case listed as "doctor to declare / MSPP to inform", declares with isolation, records MSPP informed; patient page shows both handled), dashboard checked in a browser (alert bar, outbreaks, weekly table, recording MSPP and closing).

**Migration:** `20261208020000_surveillance` (new enum value `focal`, new table).

## 2026-12-08 — Lab (roadmap item 5)

**What changed.** In the consultation the doctor (or a nurse) picks lab tests, each can be marked urgent; priced tests go on the bill at once (a test's code matches the price list, e.g. `LAB-MAL`). Catalog of 18 common tests with result type, unit, adult normal ranges (by sex where they differ) and critical thresholds: malaria/HIV/syphilis/hepatitis B/typhoid/cholera/pregnancy/sickle-cell rapid tests, haemoglobin, haematocrit, glucose, white cells, platelets, creatinine, sputum smear (TB), blood group, urine dipstick and stool exam (free text); any other "lab" line of the facility's price list can also be ordered (free-text result). New role **lab** (demo "Laboratwa Demo", PIN 777777) whose home is the **Laboratwa** worklist (urgent first, then oldest; nurses also have it, since they often run rapid tests): mark the sample taken, enter the result (buttons for choices, a number with the normal range shown, or text); the flag (low/high/abnormal/CRITICAL) appears while typing, and a critical result shows "call the doctor now". Results can be corrected (the correction replaces the result; only once per result). Results come back to the doctor: tags on the queue rows ("Lab: 2 waiting", "Results: 2", "CRITICAL result"), a results panel at the top of the consultation, and the lab panel on the patient page, where a doctor or nurse can cancel a test without a result (its bill line is cancelled with the same reason). Dashboard: **Laboratwa** page (tests waiting, results today, critical in 7 days, median turnaround, lists) and lab results on the patient page.

**Safety.** The server works out the flag itself from the catalog and the patient's sex (it does not trust the tablet's flag). Orders only from doctors, supervisors and nurses; sample/results also from the lab; never from other roles (`not_allowed`). A result must belong to an existing order of the same patient.

**Waiting for Jhon.** Confirm the test list, units, normal ranges and critical thresholds with the pilot lab (`packages/core/src/lab.ts`); children's ranges are not yet separate.

**Verification.** core (flags by sex, critical first, choices, corrections), server sync test (roles, flag recomputed — a tablet "normal" for Hb 6.1 g/dL is stored as critical low —, correction once), tablet test (billing on order, worklist order, summary per visit, cancel cancels the bill line, no cancel after a result), full UI flow against a running server (doctor orders urgent glucose, blood group and priced haemoglobin; cancels haemoglobin from the patient page and the bill line is cancelled; lab sees the urgent row, marks sample taken, enters 450 mg/dL → CRITICAL warning, blood group O+; server rows checked), dashboard lab page checked in a browser.

**Migration:** `20261208030000_lab` (new enum value `lab`, two new tables).

## 2026-12-08 — Inpatient care (roadmap item 6)

**What changed.** A **hospital stay** is now a record of its own. A doctor admits a patient from the consultation ("Anrejistre epi entène") or from the patient page: ward (suggested from the wards in use), bed, reason (filled from the active diagnoses); a warning shows if the bed already has a patient. The patient page then shows a big **Dosye entènman** button (ward, bed, day of stay), which opens the inpatient file:
- **Medication chart** (Fèy medikaman): every medicine prescribed from the admission on, with its dose times for the day (once a day 08:00; twice 08/20; 3 times 06/14/22; 4 times 06/12/18/22; every 6 h 00/06/12/18; every 8 h 06/14/22; a one-off at the time prescribed; "as needed" with a "give now" button), each shown as given / refused / held / not available / due now / late (over an hour) / later; a nurse taps a dose to record it (a reason is required unless it was given); previous days can be viewed.
- **Ward round** (doctors): how the patient is, the plan, new medicines and lab tests in the same form; doctors' notes listed.
- **Nursing notes** (nurses and doctors), listed with author and time.
- Lab tests and results, record vitals, change bed.
- **Discharge** (doctors): home, referred, or left against advice; condition (improved/unchanged/worse), diagnosis and medicines prefilled, summary, advice, and a **follow-up appointment** that is booked automatically. Saving prints the **discharge summary**, or for a referral the **referral letter** with a QR code (facility, patient number, stay id), the urgency, lab results, and a tear-off **counter-referral** slip for the receiving team; when the reply comes back it is typed in on the same page.
- **Shift handover** sheet per ward (from the ward screen, printable): bed, patient, day of stay, reason, MEWS, late doses, tests waiting, last nursing note.
- **Appointments**: booked visits for today now appear at the top of the queue with an "Arrived" button (this is also where follow-ups land).
- Dashboard: **Tablo kabann** (bed board by ward, admitted now, admissions and discharges in 7 days, average stay over 30 days, referrals still waiting for a counter-referral) and stays on the patient page.

**Safety.** Server: only doctors and supervisors admit and change a stay's outcome (discharge/referral); nurses can move beds, record counter-referrals and chart doses; a dose must belong to a prescription of the same patient. Patients put on a ward before stays existed keep the old simple discharge button.

**Test fixes.** The UI flow now waits for the first sync to finish before reading stock (the test server's growing data made the first download arrive in pages), and waits for the lab panel to load.

**Waiting for Jhon.** Confirm the standard dose times per frequency (`packages/core/src/inpatient.ts`, DOSE_HOURS) with the pilot's nursing lead.

**Verification.** core (dose times by frequency and course end, states due/late/upcoming, day of stay, in UTC and Haiti time), server sync test (who may admit/discharge/move beds, doses tied to prescriptions), tablet test (admit once, chart and record a dose, bed taken, move bed, discharge with booked follow-up, arrival), full UI flow three times against a running server (doctor admits from the patient page, round with an "as needed" Paracetamol, gives a dose; nurse writes a note, cannot see rounds or discharge, handover lists the patient; doctor refers urgently to HUEH, letter with QR, labs and counter-referral slip; counter-referral recorded; server rows checked), bed board checked in a browser.

**Migration:** `20261208040000_inpatient` (two new tables).

## 2026-12-08 — Death, mortuary, medico-legal cases and custody (roadmap item 7)

**What changed.**
- **Death** (doctors only, from the patient page "Deklare desè"): date and time, place (ward, emergency, outpatient, dead on arrival), the cause chain (a) immediate (b) due to (c) underlying with ICD-10 suggestions, other conditions, and the manner of death (natural, accident, suicide, homicide, undetermined, under investigation). It ends the stay (status "died"), closes the visit, takes the patient off the ward, and the patient page shows a black **MOURI** banner. Printable **death certificate** (number DC-year-XXXXXX) and **body tag** with QR code.
- **The body** is followed in a log that cannot be edited: family told (who, relation, phone), moved to the mortuary (drawer/shelf), **authority clearance** (doctors; authority and reference), **release** (to whom, relation, ID number, phone). A body from a death that is not natural cannot be released before clearance — the tablet refuses and so does the server; it is released once and only to a named person. **Alerts**: family not told after 24 h; body unclaimed after 72 h (Mòg list from the ward screen, red strip on the ward screen, dashboard).
- **Medico-legal case** (doctors, nurses, supervisors): type (assault, gunshot, stab, sexual violence, road accident, domestic violence, child abuse, burns, poisoning, other), what happened in the patient's words, injuries by body region with type and size shown as numbered marks on a **body map**, days of incapacity (ITT), authority and reference; **evidence chain** (collected with seal number, handed over to a named officer with ID — the list shows who holds each item); authorities notified; **medico-legal certificate** (printing records who it was issued to). The file is **restricted**: other roles (reception, cashier, pharmacy, lab, focal point) see only that a restricted file exists and no clinical details on the patient page.
- **Custody**: authority, reference, escort officer, badge, phone; restrictions (guard present, no visitors, no phone, restrained). A **restrained** patient must be checked at least every 2 hours (circulation, skin, needs): overdue checks show on the patient page, the ward screen and the dashboard. Escort changes are logged.
- Dashboard: **Desè ak legal** page (deaths in 30 days with causes, manner and certificate number; bodies in the facility with unclaimed/family/held flags; patients in custody with overdue checks; open medico-legal cases), a menu badge and the red alert bar for unclaimed bodies and overdue restraint checks; death and legal history on the patient page.

**Safety.** Server: only doctors and supervisors confirm deaths and give clearance; body steps by doctors, nurses, supervisors and reception; evidence, certificates and restraint checks by doctors, nurses and supervisors. Every step must belong to a death or case of the same patient.

**Note.** Restricted details are hidden by role on the tablet, but the records are on every tablet of the facility (like the rest of the clinical record); encrypting them per role is a possible later step.

**Waiting for Jhon.** (1) The MSPP death certificate format (we print our own layout with the WHO cause chain). (2) The legal steps for a body from an unnatural death in Haiti (who gives clearance: juge de paix, commissaire du gouvernement, police?) and for the medico-legal certificate. (3) The 72-hour unclaimed threshold and the 2-hour restraint check interval (`packages/core/src/legal.ts`).

**Test fixes.** The UI flow now waits for the right patient page before acting (a quick click could land on the previous patient).

**Verification.** core (body path, clearance, unclaimed and family alerts, evidence chain, overdue restraint checks, certificate number), server sync test (roles, release before clearance / without a name / twice refused, orphan steps wait), tablet tests (death ends the stay; body held then released once; restricted case; overdue restraint check), full UI flow twice against a running server (doctor opens a medico-legal case for a gunshot wound with an injury on the body map, collects a bullet and hands it to an officer; custody with restraint and a check; reception sees only the restricted notice; doctor confirms a homicide death, family told, mortuary, release blocked until the judge's clearance, then released; certificate checked), dashboard page checked in a browser.

**Migration:** `20261209000000_death_legal` (three new tables).

## 2026-12-08 — MSPP monthly report, FHIR export, export audit log (roadmap item 8, partly)

**What changed.**
- **Rapò MSPP** page on the dashboard (pick a month; print; CSV download), counts only, no names: consultations by age group (<1, 1–4, 5–14, 15–49, 50+, unknown) and sex; new patients; top 10 diagnoses counted once per patient (removed or replaced diagnoses left out) with the notifiable ones marked; notifiable diseases and warning signs by age group (cases ruled out counted apart); hospitalisation (admissions, discharges home / referred / left / died, bed-days inside the month, average stay); deaths (within 48 h of admission, after 48 h, not admitted; by manner; top underlying causes); lab tests with a result in the month and positivity for yes/no tests; referrals out by destination.
- **FHIR R4 export** (JSON Bundle): from a patient's dashboard page, "Download record (FHIR)" gives Patient, Encounters, Conditions (ICD-10), AllergyIntolerance, vital signs (LOINC-coded Observations), lab results (with interpretation flags) and MedicationRequests — only what is still valid (removed/replaced/corrected entries left out). From the Admin page, "Export patients for the client registry" gives every Patient as a transaction bundle (PUT by id) ready for OpenCR or another FHIR server. Identifiers: the facility patient number, MRN, national ID (CIN/NIF) when present, and Swen's own id; year-only birth dates are kept as years; deaths as deceasedDateTime.
- **Export audit log** (production-readiness item): every export — the existing vital-signs CSV, the MSPP CSV, FHIR per patient, FHIR all patients — is recorded with time, kind, scope, row count, IP and browser, and listed on the Admin page.

**Checked.** Without the admin login every export redirects to the login page.

**Waiting for Jhon.** (1) The official MSPP monthly form (SISNU / DHIS2 data elements) so the report can match it line by line, or be sent to DHIS2 directly. (2) For OpenCR: the national registry's address and credentials, and which identifier system to use for the patient number. (3) Insurance (unchanged): insurers, claim forms, price lists.

**Verification.** core tests for the report (age groups, once-per-person diagnoses, removals, cases ruled out, bed-days across the month boundary, deaths within 48 h, lab positivity with corrections, referrals) and FHIR builders (identifiers, LOINC, ICD-10, interpretations, transaction bundle); server test building a month from synced records; in a browser against the local server: report page, CSV, FHIR per patient and for all patients, export log on the Admin page; full UI flow still passes.

**Migration:** `20261209010000_export_log` (one new table).

## 2026-12-18 — Admin login brute-force brake in the database

**What changed.**
- The dashboard login (`login` in `apps/server/src/app/actions.ts`) no longer keeps one in-memory counter under the key `"admin"`. Failed passwords are now counted in a new table `LoginThrottle`, so all server instances (Vercel) share the counts, in `apps/server/src/lib/login-throttle.ts`:
  - **Per client IP:** 5 wrong passwords within 15 min lock that IP for 15 min. Other IPs, including the supervisor's, can still log in.
  - **Globally:** 30 wrong passwords from all IPs together within 15 min lock the login for everyone for 15 min, against guessing spread over many addresses. Attempts made while locked are not counted, so a single IP can never trigger the global lock (it needs at least 6 addresses).
  - A correct password clears that IP's count. Rows untouched for 24 h are deleted on the next failure. Counting locks the row, so parallel attempts all count.
- New `apps/server/src/lib/client-ip.ts` (first `x-forwarded-for` entry, then `x-real-ip`), now also used by the export audit log.

**Verification** (clean `npx npm@11.21.1 ci`, throwaway local PostgreSQL 16, the CI env, `CI=true`): `npm run typecheck` pass; `db:deploy` applied all 12 migrations; `prisma migrate diff` (database vs `schema.prisma`) no difference; `npm test` pass (core 138, field 16 + 2 skipped, server 42 incl. 7 new in `test/login-throttle.test.ts`: per-IP lock, other IPs unaffected, window expiry, clear on success, global lock over many IPs, parallel failures, stale rows); `npm run build` pass. Not tried against a deployed server.

**Note.** The IP comes from the proxy headers. On Vercel the platform sets them; behind another proxy (a local clinic server), the proxy must overwrite `x-forwarded-for`, or a client can rotate fake IPs and only the global lock applies.

**Question for the owner.** Are the thresholds right (5 per IP / 30 global per 15 min, 15 min lock)? The global lock still lets someone with many addresses lock the supervisor out for 15 min at a time; the numbers are constants at the top of `login-throttle.ts`.

**Migration:** `20261218000000_login_throttle` (one new table).

## 2026-12-17 — Appointments; fix a race in the login brake

**What changed.**
- **Appointments** on the tablet: "Pran randevou" on the patient page (reception, nurses, doctors, supervisors): day, time, service (starting on the service last used at the front desk), note; shows how many appointments the day and the time slot already have; one appointment per patient per day (a second one shows the existing one instead). **Randevou** screen (menu for reception and supervisors): any day, with the day's tally (booked / came / did not come / cancelled) and, per appointment, **Li rive** (arrived: joins the queue and the consultation is charged exactly like a walk-in), **Pa vini** (no-show, once its time has passed), **Anile**, and **Bay lòt randevou** after a no-show. New visit status `missed` (booked → missed; missed → arrived late or booked again). The appointments strip on the queue also charges on arrival and can mark a no-show; a walk-in check-in for someone booked today uses the booking (counted as kept). Doctors can set a **follow-up date** in the consultation. The patient page lists the next appointments.
- Dashboard **Randevou** page: today, no-shows today, the next 14 days at a glance (click a day for its list with phone numbers), no-show rate over 30 days.
- **Fix (from PR #12, login brake)**: two wrong passwords at the same moment could both try to create the counter row and one crashed (duplicate key) — the row is now created atomically. The parallel test that caught it passes repeatedly.

**Waiting for Jhon.** SMS/WhatsApp appointment reminders need a messaging account (same as the alerts).

**Verification.** core (status moves, day tally, no-show rate), tablet tests (one booking per day, day and upcoming lists, arrival joins the queue and charges, no-show then late arrival, walk-in already in the queue closes the booking without a second charge), full UI flow twice against a running server (reception books for tomorrow from the patient page, sees it on the day list without an "arrived" button before the day, cancels it), dashboard page checked in a browser.

No migration (the visit status is stored as text).

## 2026-12-17 — Insurance: insurers, coverage, insurer share, monthly claims (roadmap item 8, generic part)

**What changed.**
- **Insurers** are managed on the dashboard (**Asirè ak reklamasyon** page): code, name, usual share paid (%), active or not; they reach the tablets like the price list. The seed adds one example, "Asirans Demo" (80 %).
- **A patient's insurance** (tablet patient page, front desk / cash desk / supervisors): insurer, member number, policy holder and relation when it is not the patient, a share that overrides the insurer's usual one, valid-until date; one plan at a time (a new one ends the old one); "end this insurance".
- **Every new bill line** (check-in, appointment arrival, lab, pharmacy, manual) records the insurance in force and the **insurer's share**, rounded to the gourde; a cancellation takes back exactly that share. The bill shows the insurer's part per line, a banner "Insured: … pays 80 %", and the totals **Asirans peye / Pasyan peye**; the balance the cash desk collects is now the **patient's part** only (the cash-desk list of who owes follows).
- **Monthly claims** (dashboard): for a month, each insurer's lines not yet claimed (cancelled lines left out); "Prepare the claim" freezes them (a line can be on one claim only); the claim page lists date, patient, member number, code, amount and insurer share; a line the insurer refuses can be marked **rejected** with a reason (the amount claimed drops); **mark as sent** (with a reference), **record the payment** (full → paid, less → partly paid); print and **CSV** (Haiti date and time, names, member numbers, amounts in HTG). The CSV download is in the export log. The page shows what is still owed by insurers.
- Server: only the front desk, cash desk and supervisors record coverage. A charge keeps its insurer share only if the coverage is that patient's and the share is between 0 and the amount; otherwise the charge is kept without a share (a bill never blocks care). A cancellation's share is always the opposite of the original's, whatever the tablet sent.

**Not yet (waiting for Jhon).** The real insurers, their claim forms and price lists (some insurers pay their own tariff rather than a percentage of ours; some exclude services or need pre-authorisation). A rejected line is not moved to the patient's bill automatically.

**Verification.** core (coverage in force, share rounding, bill split, claimable lines), server sync test (coverage roles, valid/invalid shares, cancellation share, pull), tablet test (shares on charges, cancellation, bill split, plan override, ended insurance), full UI flow twice against a running server (reception adds insurance, books a visit for today, marks the arrival; the bill shows "asirans 400 HTG" and "Asirans peye 400 HTG"), dashboard checked in a browser (prepare December's claim, reject a line, mark sent, partial payment, CSV, nothing left to claim afterwards).

**Migration:** `20261218010000_insurance` (two new nullable columns on Charge; four new tables).

## 2026-12-17 — Rate limits on the device endpoints (production-readiness item 4)

**What changed.** The dashboard login's brute-force brake is now a shared throttle (`apps/server/src/lib/throttle.ts`), counted in the database so all server instances agree, used by three entry points:
- **Dashboard login:** unchanged (5 wrong passwords per network, 30 overall, in 15 minutes → 15-minute lock). Its counts keep their old keys.
- **Tablet enrollment** (`POST /api/v1/enroll`): 10 wrong or expired setup codes from one network in 15 minutes lock that network for 15 minutes; 50 overall lock enrollment for everyone. A successful enrollment clears that network's count. The tablet says "Too many wrong codes from this network. Wait 15 minutes, then try again." in Kreyòl, French and English.
- **Cabinet door sensors** (`POST /api/v1/cabinet/events`): 20 bad tokens from one network in 15 minutes lock that network for 15 minutes. No lock for everyone: one client could otherwise silence every cabinet. A cabinet sharing a network with a flooding client gets refused too, but its firmware queues events and retries, so they arrive late, not lost.
- A locked client gets HTTP 429 with the error `too_many_attempts` and the time it may try again.

**Verification.** New server tests (enroll lock per network and overall, success clears the count, cabinet lock per network only, entry points counted apart) plus the existing login tests; HTTP check against a running build (the 11th wrong code from one network gets 429 while another network still gets a normal answer; the 21st bad cabinet token gets 429); full suites and the UI flow.

No migration (uses the existing LoginThrottle table).

## 2026-12-17 — Demo seed guard (production-readiness item 5)

**What changed.** `npm run db:seed` creates staff with known PINs (111111 …), so it now refuses to run, with exit code 1 and a plain message, when `NODE_ENV=production` or when the database holds any facility other than the demo one it would create. `-- --force` overrides both, for a deliberate demo. One difference from the TODO wording ("refuse when the database already has facilities"): re-running on a database whose only facility is the demo is still allowed, because the seed only adds what is missing and the local test routine re-runs it; the danger is a database with a real facility, and that is refused. Documented in `docs/DEPLOY.md`.

**Verification.** Unit tests for the rule; on the local demo database: normal re-run works, `NODE_ENV=production` refuses, an added real facility makes it refuse and name it, `--force` goes through.
## 2026-12-17 — Missing or weak secrets stop the server at start (production-readiness item 6)

**What changed.**
- `src/lib/env-check.ts` checks every setting: DATABASE_URL set; ADMIN_PASSWORD set, not the `.env.example` value, at least 12 characters; SESSION_SECRET at least 32 characters; KEY_ENCRYPTION_KEY 32 bytes in base64; STAFF_SESSION_DAYS a positive number if set. Messages name the setting, never its value.
- **At start** (`src/instrumentation.ts`): with any problem the server logs the list and refuses to serve (every request gets a bare 500 that shows nothing).
- **At deploy:** a Vercel *production* build runs the same check (in `next.config.ts`) and fails with the list, so the live version keeps running instead of being replaced by one that cannot start. The secrets are set for Production only and marked sensitive, so I could not see them; if this build fails on Vercel, the fix is in Vercel → Settings → Environment Variables, and the site stays up meanwhile.
- The login also refuses a weak password (defence in depth).

**Verification.** Unit tests; locally a server started with a short ADMIN_PASSWORD logs the problem and returns 500 without details; a normal start works; a production build with a short password fails with the message, a correct one and a normal build pass; full suites and the UI flow.

## 2026-12-17 — Translated error and not-found pages (production-readiness item 7)

**What changed.** The dashboard no longer shows Next's default English error pages.
- **Error inside a page** (`app/(dash)/error.tsx`, and `app/error.tsx` for pages outside the dashboard): "Gen yon pwoblèm" with a short explanation (nothing entered on the tablets is lost; try again, then tell the supervisor), **Try again** and **Back to the summary**, in the chosen language, keeping the dashboard menu. It never shows the error message, only Next's reference number, which matches the entry in the server log.
- **Root failure** (`app/global-error.tsx`): the same message in Kreyòl, French and English, since the chosen language is unknown there.
- **Unknown page** (`app/not-found.tsx`): "Paj la pa egziste" with a link back, in the chosen language.

**Verification.** In a browser against a build with a temporary page that throws a message marked secret: status 500, the dashboard menu stays, Kreyòl text and reference shown, the secret message is absent from the page and present in the server log; French after switching language; an unknown address gives 404 with the French page. The temporary page was removed before committing. Full suites pass.

## 2026-12-17 — npm audit: 0 vulnerabilities (production-readiness item 8)

**What changed.** `npm audit` went from 11 findings (2 critical, 3 high, 6 moderate) to none:
- `npm audit fix` (no breaking changes): vite 8.3.5 → 8.4.4 (critical: dev-server remote code execution), cross-spawn (critical), semver and terser (moderate).
- `effect` (high, ReDoS) comes from `prisma` → `@prisma/config`, which pins 3.20.0; npm's own fix was to downgrade Prisma to 6. Instead an `overrides` entry lifts it to 3.22.6 (same major).
- `glob`/`minimatch` (moderate) come from the PWA plugin's `workbox-build` (build-time only); a scoped override gives it glob 15.0.8 / minimatch 11.0.17 instead of downgrading vite-plugin-pwa.
- Installed with the pinned `npx npm@11.21.1`; `package-lock.json` keeps its `libc` entries.

**Verification.** Prisma client generates; the field app builds with the same 17 precached files (smaller because of the vite update); full build, all suites, lint and the UI flow pass. CI runs `prisma migrate deploy` (the Prisma engine download is blocked in this sandbox, so `validate`/`migrate status` were not run locally).

## 2026-12-17 — npm 11 required (production-readiness item 9; last of the list)

**What changed.** `package.json` `engines` now requires npm 11 and `.npmrc` sets `engine-strict=true`, so `npm install` with npm 10 stops with EBADENGINE instead of quietly removing the `libc` entries from `package-lock.json`. Only installs are affected: `npm run …` still works with npm 10, so Vercel (install already runs `npx -y npm@11.21.1`, build runs the system npm) and CI (installs npm 11.21.1 first) are unchanged. README explains why and lists every setting the tests and server read (`TEST_DATABASE_URL`, the `SWEN_E2E_*` ones, `DIRECT_DATABASE_URL` and the secrets); `docs/DEPLOY.md` shows the real install command.

**Verification.** npm 10 install → EBADENGINE; npm 11 install works; npm 10 `run typecheck` and `run build` still pass.

All production-readiness items are done. The only open roadmap item is 8 (insurance), waiting for Jhon's real insurers and forms.
