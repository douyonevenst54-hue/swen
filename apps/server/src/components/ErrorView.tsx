"use client";

import { createTranslator, DEFAULT_LOCALE, isLocale } from "@swen/core";
import { useEffect, useState } from "react";

/**
 * Shown by the error boundaries. Never shows the error's message (it can hold
 * internal details); only Next's digest, which matches the server log entry.
 * The language comes from <html lang>, which the root layout sets.
 */
export function ErrorView({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [lang, setLang] = useState<string>(DEFAULT_LOCALE);
  useEffect(() => {
    setLang(document.documentElement.lang);
    console.error(error);
  }, [error]);
  const t = createTranslator(isLocale(lang) ? lang : DEFAULT_LOCALE);
  return (
    <main className="error-page">
      <div className="card">
        <h1>{t("err.title")}</h1>
        <p>{t("err.body")}</p>
        {error.digest ? <p className="muted small">{t("err.ref", { ref: error.digest })}</p> : null}
        <div className="form-actions">
          <button type="button" className="btn btn-primary" onClick={reset}>
            {t("err.retry")}
          </button>
          <a className="btn" href="/">
            {t("err.home")}
          </a>
        </div>
      </div>
    </main>
  );
}
