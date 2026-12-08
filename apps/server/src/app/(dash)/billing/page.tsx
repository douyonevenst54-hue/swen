import { formatHtg, localDay, PriceCategory, summarizeBill, totalsByMethod, cashDifference, type CashClosing, type MessageKey, type PaymentMethod } from "@swen/core";
import Link from "next/link";
import { createPrice, togglePrice, updateItemPrice, updatePrice } from "@/app/billing-actions";
import { ActionForm } from "@/components/ActionForm";
import { Section, Stat } from "@/components/ui";
import { db } from "@/lib/db";
import { currentFacility } from "@/lib/facility";
import { getI18n } from "@/lib/locale";

const gourdes = (centimes: number | null) => (centimes == null ? "" : formatHtg(centimes, { currency: false }).replace(/ /g, ""));

export default async function BillingPage() {
  const { t, fmtDateTime, locale } = await getI18n();
  const { facility } = await currentFacility();
  if (!facility) return null;

  // "Today" in Haiti: from local midnight, give or take a day in UTC, then filtered exactly.
  const today = localDay(new Date());
  const since = new Date(Date.now() - 36 * 3_600_000);
  const [prices, items, chargesToday, paymentsToday, closings, allCharges, allPayments, staff] = await Promise.all([
    db().servicePrice.findMany({ where: { facilityId: facility.id }, orderBy: [{ active: "desc" }, { category: "asc" }, { name: "asc" }] }),
    db().item.findMany({ where: { facilityId: facility.id, active: true }, orderBy: { code: "asc" } }),
    db().charge.findMany({ where: { facilityId: facility.id, createdAt: { gte: since } }, select: { amount: true, createdAt: true } }),
    db().payment.findMany({ where: { facilityId: facility.id, createdAt: { gte: since } }, select: { amount: true, method: true, createdAt: true } }),
    db().cashClosing.findMany({ where: { facilityId: facility.id }, orderBy: { createdAt: "desc" }, take: 20 }),
    db().charge.groupBy({ by: ["patientId"], where: { facilityId: facility.id }, _sum: { amount: true } }),
    db().payment.groupBy({ by: ["patientId", "method"], where: { facilityId: facility.id }, _sum: { amount: true } }),
    db().staff.findMany({ where: { facilityId: facility.id }, select: { id: true, name: true } }),
  ]);
  const isToday = (d: Date) => localDay(d) === today;
  const received = totalsByMethod(paymentsToday.filter((p) => isToday(p.createdAt)).map((p) => ({ amount: p.amount, method: p.method as PaymentMethod })));
  const receivedTotal = Object.entries(received).reduce((s, [m, v]) => (m === "waiver" ? s : s + v), 0);
  const chargedToday = chargesToday.filter((c) => isToday(c.createdAt)).reduce((s, c) => s + c.amount, 0);

  // Balances per patient: charges minus payments and waivers.
  const paidBy = new Map<string, { amount: number; method: PaymentMethod }[]>();
  for (const p of allPayments) paidBy.set(p.patientId, [...(paidBy.get(p.patientId) ?? []), { amount: p._sum.amount ?? 0, method: p.method as PaymentMethod }]);
  const balances = allCharges
    .map((c) => ({ patientId: c.patientId, balance: summarizeBill([{ amount: c._sum.amount ?? 0 }], paidBy.get(c.patientId) ?? []).balance }))
    .filter((b) => b.balance > 0)
    .sort((a, b) => b.balance - a.balance);
  const owed = balances.reduce((s, b) => s + b.balance, 0);
  const topPatients = await db().patient.findMany({ where: { id: { in: balances.slice(0, 15).map((b) => b.patientId) } }, select: { id: true, givenName: true, familyName: true, number: true } });
  const patientById = new Map(topPatients.map((p) => [p.id, p]));
  const staffName = new Map(staff.map((s) => [s.id, s.name]));
  const itemName = (i: { nameHt: string; nameFr: string }) => (locale === "fr" ? i.nameFr : i.nameHt);

  return (
    <>
      <div className="page-head">
        <h1>{t("dash.billing.title")}</h1>
      </div>

      <div className="stats">
        <Stat label={t("dash.billing.today")} value={formatHtg(receivedTotal)} />
        <Stat label={t("dash.billing.charged")} value={formatHtg(chargedToday)} />
        <Stat label={t("dash.billing.owed")} value={formatHtg(owed)} tone={owed ? "medium" : "ok"} />
      </div>

      {receivedTotal !== 0 && (
        <Section title={t("dash.billing.today")}>
          <ul className="list">
            {(Object.entries(received) as [PaymentMethod, number][])
              .filter(([, v]) => v !== 0)
              .map(([m, v]) => (
                <li key={m}>
                  <span>{t(`method.${m}` as MessageKey)}</span>
                  <span className="num">{formatHtg(v)}</span>
                </li>
              ))}
          </ul>
        </Section>
      )}

      <Section title={t("dash.billing.prices")}>
        <p className="muted">{t("dash.billing.consultationHint")}</p>
        {prices.length > 0 && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("dash.billing.code")}</th>
                  <th>{t("dash.billing.name")}</th>
                  <th>{t("dash.billing.category")}</th>
                  <th className="num">{t("dash.billing.price")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {prices.map((p) => (
                  <tr key={p.id} className={p.active ? "" : "muted"}>
                    <td>{p.code}</td>
                    <td>{p.name}</td>
                    <td>{t(`category.${p.category}` as MessageKey)}</td>
                    <td className="num">
                      <form action={updatePrice} className="inline-form">
                        <input type="hidden" name="priceId" value={p.id} />
                        <input name="price" defaultValue={gourdes(p.price)} inputMode="decimal" size={8} aria-label={`${t("dash.billing.price")} ${p.code}`} />
                        <button className="btn btn-secondary btn-sm">{t("dash.billing.save")}</button>
                      </form>
                    </td>
                    <td>
                      <form action={togglePrice}>
                        <input type="hidden" name="priceId" value={p.id} />
                        <button className="btn btn-secondary btn-sm">{p.active ? t("dash.billing.deactivate") : t("dash.billing.activate")}</button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <ActionForm action={createPrice} submitLabel={t("dash.billing.addPrice")}>
          <div className="form-row">
            <label>
              {t("dash.billing.code")}
              <input name="code" required maxLength={30} placeholder="CONS-GEN" />
            </label>
            <label>
              {t("dash.billing.name")}
              <input name="name" required maxLength={120} placeholder={t("visit.defaultService")} />
            </label>
            <label>
              {t("dash.billing.category")}
              <select name="category" defaultValue="consultation">
                {PriceCategory.options.map((c) => (
                  <option key={c} value={c}>
                    {t(`category.${c}` as MessageKey)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("dash.billing.price")}
              <input name="price" required inputMode="decimal" placeholder="500" />
            </label>
          </div>
        </ActionForm>
      </Section>

      <Section title={t("dash.billing.medicinePrices")}>
        <p className="muted">{t("dash.billing.medicineHint")}</p>
        {items.length === 0 ? (
          <p className="muted">{t("inventory.empty")}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("dash.billing.code")}</th>
                  <th>{t("dash.billing.name")}</th>
                  <th className="num">{t("dash.billing.price")}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.id}>
                    <td>{i.code}</td>
                    <td>
                      {itemName(i)} <small className="muted">/ {i.unit}</small>
                    </td>
                    <td className="num">
                      <form action={updateItemPrice} className="inline-form">
                        <input type="hidden" name="itemId" value={i.id} />
                        <input name="price" defaultValue={gourdes(i.price)} inputMode="decimal" size={8} placeholder="—" aria-label={`${t("dash.billing.price")} ${i.code}`} />
                        <button className="btn btn-secondary btn-sm">{t("dash.billing.save")}</button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title={t("dash.billing.balances")}>
        {balances.length === 0 ? (
          <p className="muted">{t("dash.billing.none")}</p>
        ) : (
          <ul className="list">
            {balances.slice(0, 15).map((b) => {
              const p = patientById.get(b.patientId);
              return (
                <li key={b.patientId}>
                  <Link href={`/patients/${b.patientId}`}>
                    {p ? `${p.givenName} ${p.familyName}` : "—"} {p?.number ? <small className="muted">{p.number}</small> : null}
                  </Link>
                  <span className="num">{formatHtg(b.balance)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      <Section title={t("dash.billing.closings")}>
        {closings.length === 0 ? (
          <p className="muted">{t("dash.billing.none")}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{t("dash.billing.cashier")}</th>
                  <th>{t("dash.billing.period")}</th>
                  <th className="num">{t("method.cash")}</th>
                  <th className="num">{t("dash.billing.counted")}</th>
                  <th className="num">{t("dash.billing.difference")}</th>
                </tr>
              </thead>
              <tbody>
                {closings.map((c) => {
                  const expected = (c.expected ?? {}) as CashClosing["expected"];
                  const diff = cashDifference({ expected, countedCash: c.countedCash });
                  return (
                    <tr key={c.id}>
                      <td>{staffName.get(c.createdBy) ?? "—"}</td>
                      <td>
                        {fmtDateTime(c.from)} → {fmtDateTime(c.to)}
                      </td>
                      <td className="num">{formatHtg(expected.cash ?? 0)}</td>
                      <td className="num">{formatHtg(c.countedCash)}</td>
                      <td className={`num ${diff < 0 ? "text-high" : ""}`}>{formatHtg(diff)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    </>
  );
}
