import { LOCALES, LOCALE_NAMES, needsAction } from "@swen/core";
import Link from "next/link";
import { logout, setFacility, setLanguage } from "@/app/actions";
import { AutoSubmitSelect } from "@/components/AutoSubmitSelect";
import { requireAdmin } from "@/lib/admin";
import { currentFacility } from "@/lib/facility";
import { getI18n } from "@/lib/locale";
import { db } from "@/lib/db";
import { loadCases } from "@/lib/surveillance";
import { legalOverview } from "@/lib/legal";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  await requireAdmin();
  const { t, locale } = await getI18n();
  const { facility, facilities } = await currentFacility();
  // Surveillance cases nobody has handled show on every page: this is how the director is alerted.
  const legalAlerts = facility ? (await legalOverview(db(), facility.id)).alerts : 0;
  const waiting = facility ? (await loadCases(db(), facility.id, 60)).filter((c) => needsAction(c) && (c.level === "director" || c.level === "focal" || c.msppDue)) : [];

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">
          Swen
          <small>{facility?.name ?? "—"}</small>
        </div>
        <nav>
          <Link href="/">{t("dash.overview")}</Link>
          <Link href="/queue">{t("queue.title")}</Link>
          <Link href="/appointments">{t("dash.appt.title")}</Link>
          <Link href="/surveillance">
            {t("nav.surveillance")}
            {waiting.length > 0 && <span className="nav-badge">{waiting.length}</span>}
          </Link>
          <Link href="/patients">{t("dash.patients")}</Link>
          <Link href="/beds">{t("dash.beds.title")}</Link>
          <Link href="/legal">
            {t("dash.legal.title")}
            {legalAlerts > 0 && <span className="nav-badge">{legalAlerts}</span>}
          </Link>
          <Link href="/lab">{t("dash.lab.title")}</Link>
          <Link href="/reports">{t("report.nav")}</Link>
          <Link href="/inventory">{t("dash.inventory")}</Link>
          <Link href="/billing">{t("dash.nav.billing")}</Link>
          <Link href="/insurance">{t("dash.ins.title")}</Link>
          <Link href="/trace">{t("dash.trace")}</Link>
          <Link href="/labels">{t("dash.labels")}</Link>
          <Link href="/admin">{t("dash.admin")}</Link>
        </nav>
        <div className="side-bottom">
          {facilities.length > 1 && (
            <form action={setFacility}>
              <AutoSubmitSelect name="facilityId" value={facility?.id ?? ""} label={t("dash.facility")} options={facilities.map((f) => ({ value: f.id, label: f.name }))} />
            </form>
          )}
          <form action={setLanguage}>
            <AutoSubmitSelect name="locale" value={locale} label={t("settings.language")} options={LOCALES.map((l) => ({ value: l, label: LOCALE_NAMES[l] }))} />
          </form>
          <form action={logout}>
            <button className="btn btn-secondary" type="submit">
              {t("dash.logout")}
            </button>
          </form>
        </div>
      </aside>
      <main className="main">
        {waiting.length > 0 && (
          <Link href="/surveillance" className="surv-alert">
            {t("dash.surv.alert", { n: waiting.length })}
          </Link>
        )}
        {legalAlerts > 0 && (
          <Link href="/legal" className="surv-alert">
            {t("dash.legal.alert", { n: legalAlerts })}
          </Link>
        )}
        {children}
      </main>
    </div>
  );
}
