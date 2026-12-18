import Link from "next/link";
import { getI18n } from "@/lib/locale";

export default async function NotFound() {
  const { t } = await getI18n();
  return (
    <main className="error-page">
      <div className="card">
        <h1>{t("err.notFoundTitle")}</h1>
        <p>{t("err.notFoundBody")}</p>
        <div className="form-actions">
          <Link className="btn btn-primary" href="/">
            {t("err.home")}
          </Link>
        </div>
      </div>
    </main>
  );
}
