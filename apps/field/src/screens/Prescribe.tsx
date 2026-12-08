import { allergyConflicts, Frequency, Route, suggestQuantity, type Allergy, type Item, type MessageKey } from "@swen/core";
import { useEffect, useMemo, useState } from "react";
import { Banner, Field } from "../app/components";
import { useApp } from "../app/store";
import type { PrescriptionInput } from "../lib/prescriptions";
import { listItems } from "../lib/repo";

export type RxDraft = PrescriptionInput & { key: string };

const ROUTES = Route.options;
const FREQUENCIES = Frequency.options;

/** Prescription lines inside the consultation. Saved together with the note. */
export function PrescriptionEditor({ drafts, setDrafts, allergies }: { drafts: RxDraft[]; setDrafts: (f: (d: RxDraft[]) => RxDraft[]) => void; allergies: Allergy[] }) {
  const { t, locale } = useApp();
  const [items, setItems] = useState<Item[]>([]);
  const [q, setQ] = useState("");
  const [line, setLine] = useState<RxDraft | null>(null);
  useEffect(() => void listItems().then((all) => setItems(all.filter((i) => i.active))), []);
  const name = (i: Item) => (locale === "fr" ? i.nameFr : i.nameHt);
  const matches = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s.length < 2 ? [] : items.filter((i) => `${i.nameHt} ${i.nameFr} ${i.code}`.toLowerCase().includes(s)).slice(0, 8);
  }, [q, items]);

  const start = (item: Item | null, drug: string) => {
    setLine({ key: crypto.randomUUID(), itemId: item?.id ?? null, drug, dose: "1", route: "po", frequency: "tid", durationDays: 5, quantity: 15, instructions: "", allergyOverride: null });
    setQ("");
  };

  return (
    <fieldset className="subgroup">
      <legend>{t("rx.title")}</legend>
      {drafts.map((d) => (
        <div key={d.key} className="dx-row">
          <span>
            <strong>{d.drug}</strong>
            <small className="block">
              {rxSummary(t, d)}
              {!d.itemId && ` · ${t("rx.outside")}`}
            </small>
            {d.allergyOverride && <small className="block text-danger">⚠ {d.allergyOverride}</small>}
          </span>
          <button type="button" className="link-button" onClick={() => setDrafts((list) => list.filter((x) => x.key !== d.key))}>
            {t("consult.remove")}
          </button>
        </div>
      ))}

      {line ? (
        <LineForm
          line={line}
          setLine={setLine}
          conflicts={allergyConflicts(allergies, line.drug)}
          onAdd={(l) => {
            setDrafts((list) => [...list, l]);
            setLine(null);
          }}
          onCancel={() => setLine(null)}
        />
      ) : (
        <>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("rx.search")} aria-label={t("rx.search")} />
          {q.trim().length >= 2 && (
            <ul className="plain-list">
              {matches.map((i) => (
                <li key={i.id}>
                  <button type="button" onClick={() => start(i, name(i))}>
                    <span>
                      {name(i)} <small className="muted">{i.unit}</small>
                    </span>
                    {allergyConflicts(allergies, `${i.nameHt} ${i.nameFr}`).length > 0 && <span className="tag tag-danger">{t("rx.allergyShort")}</span>}
                  </button>
                </li>
              ))}
              <li>
                <button type="button" onClick={() => start(null, q.trim())}>
                  <span>{t("rx.addOutside", { text: q.trim() })}</span>
                </button>
              </li>
            </ul>
          )}
        </>
      )}
    </fieldset>
  );
}

function LineForm({ line, setLine, conflicts, onAdd, onCancel }: { line: RxDraft; setLine: (l: RxDraft) => void; conflicts: Allergy[]; onAdd: (l: RxDraft) => void; onCancel: () => void }) {
  const { t } = useApp();
  const set = (change: Partial<RxDraft>) => {
    const next = { ...line, ...change };
    // Keep the quantity in step with the course while the doctor has not typed one.
    if (("dose" in change || "frequency" in change || "durationDays" in change) && next.itemId) {
      const s = suggestQuantity(next.dose, next.frequency, next.durationDays);
      if (s != null) next.quantity = s;
    }
    setLine(next);
  };
  const needsOverride = conflicts.length > 0;
  const ok = line.drug.trim() && line.dose.trim() && (!line.itemId || line.quantity > 0) && (!needsOverride || line.allergyOverride?.trim());
  return (
    <div className="stack rx-line">
      <p>
        <strong>{line.drug}</strong> {!line.itemId && <span className="tag">{t("rx.outside")}</span>}
      </p>
      {needsOverride && (
        <Banner tone="danger">
          {t("rx.allergyWarning", { list: conflicts.map((a) => `${a.substance} (${t(`allergy.severity.${a.severity}` as MessageKey)})`).join(", ") })}
        </Banner>
      )}
      <div className="grid-2">
        <Field label={t("rx.dose")}>
          <input value={line.dose} onChange={(e) => set({ dose: e.target.value })} maxLength={60} />
        </Field>
        <Field label={t("rx.route")}>
          <select value={line.route} onChange={(e) => set({ route: e.target.value as RxDraft["route"] })}>
            {ROUTES.map((r) => (
              <option key={r} value={r}>
                {t(`rx.route.${r}` as MessageKey)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("rx.frequency")}>
          <select value={line.frequency} onChange={(e) => set({ frequency: e.target.value as RxDraft["frequency"] })}>
            {FREQUENCIES.map((f) => (
              <option key={f} value={f}>
                {t(`rx.freq.${f}` as MessageKey)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("rx.days")}>
          <input type="number" inputMode="numeric" min={0} max={365} value={line.durationDays ?? ""} onChange={(e) => set({ durationDays: e.target.value === "" ? null : Number(e.target.value) })} />
        </Field>
      </div>
      {line.itemId && (
        <Field label={t("rx.quantity")} hint={t("rx.quantityHint")}>
          <input type="number" inputMode="numeric" min={1} max={10000} value={line.quantity} onChange={(e) => setLine({ ...line, quantity: Number(e.target.value) || 0 })} />
        </Field>
      )}
      <Field label={t("rx.instructions")} hint={t("common.optional")}>
        <input value={line.instructions ?? ""} onChange={(e) => setLine({ ...line, instructions: e.target.value })} maxLength={500} />
      </Field>
      {needsOverride && (
        <Field label={t("rx.overrideReason")}>
          <input value={line.allergyOverride ?? ""} onChange={(e) => setLine({ ...line, allergyOverride: e.target.value })} maxLength={300} />
        </Field>
      )}
      <button type="button" className="btn btn-primary" disabled={!ok} onClick={() => onAdd(line)}>
        {t("rx.addLine")}
      </button>
      <button type="button" className="btn btn-quiet" onClick={onCancel}>
        {t("common.back")}
      </button>
    </div>
  );
}

/** "1 · PO · 3 times a day · 5 days · 15 units" */
export function rxSummary(
  t: ReturnType<typeof useApp>["t"],
  p: Pick<PrescriptionInput, "dose" | "route" | "frequency" | "quantity"> & { itemId?: string | null; durationDays?: number | null; instructions?: string | null },
): string {
  return [
    p.dose,
    t(`rx.route.${p.route}` as MessageKey),
    t(`rx.freq.${p.frequency}` as MessageKey),
    p.durationDays ? t("rx.forDays", { n: p.durationDays }) : null,
    p.itemId && p.quantity ? t("rx.units", { n: p.quantity }) : null,
    p.instructions || null,
  ]
    .filter(Boolean)
    .join(" · ");
}
