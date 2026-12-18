"use client";

import { translate, LOCALES } from "@swen/core";
import "./globals.css";

/**
 * Last resort when the root layout itself fails. It replaces <html>, so the
 * chosen language is unknown: the message is shown in Kreyòl, French and English.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="ht">
      <body>
        <main className="error-page">
          <div className="card">
            {LOCALES.map((l) => (
              <div key={l} lang={l}>
                <h1>{translate(l, "err.title")}</h1>
                <p>{translate(l, "err.body")}</p>
              </div>
            ))}
            {error.digest ? <p className="muted small">{translate("ht", "err.ref", { ref: error.digest })}</p> : null}
            <div className="form-actions">
              <button type="button" className="btn btn-primary" onClick={reset}>
                {LOCALES.map((l) => translate(l, "err.retry")).join(" · ")}
              </button>
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
