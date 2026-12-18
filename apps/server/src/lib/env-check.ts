/**
 * Startup check of the server's settings (run from src/instrumentation.ts), so
 * a missing or weak secret stops the server at boot instead of failing on the
 * first request. Messages name the setting, never its value.
 */
export const ADMIN_PASSWORD_PLACEHOLDER = "change-me-to-a-long-passphrase";
export const ADMIN_PASSWORD_MIN = 12;

export function envProblems(e: Record<string, string | undefined>): string[] {
  const problems: string[] = [];
  const missing = (name: string) => !e[name]?.trim();

  if (missing("DATABASE_URL")) problems.push("DATABASE_URL is not set.");

  if (missing("ADMIN_PASSWORD")) problems.push("ADMIN_PASSWORD is not set.");
  else if (e.ADMIN_PASSWORD === ADMIN_PASSWORD_PLACEHOLDER) problems.push("ADMIN_PASSWORD is still the example value from .env.example.");
  else if (e.ADMIN_PASSWORD!.length < ADMIN_PASSWORD_MIN) problems.push(`ADMIN_PASSWORD must be at least ${ADMIN_PASSWORD_MIN} characters.`);

  if (missing("SESSION_SECRET")) problems.push("SESSION_SECRET is not set (generate with: openssl rand -base64 48).");
  else if (e.SESSION_SECRET!.length < 32) problems.push("SESSION_SECRET must be at least 32 characters.");

  if (missing("KEY_ENCRYPTION_KEY")) problems.push("KEY_ENCRYPTION_KEY is not set (generate with: openssl rand -base64 32).");
  else if (Buffer.from(e.KEY_ENCRYPTION_KEY!, "base64").length !== 32) problems.push("KEY_ENCRYPTION_KEY must be 32 bytes, base64-encoded.");

  if (e.STAFF_SESSION_DAYS !== undefined && e.STAFF_SESSION_DAYS !== "") {
    const n = Number(e.STAFF_SESSION_DAYS);
    if (!Number.isFinite(n) || n <= 0) problems.push("STAFF_SESSION_DAYS must be a positive number of days.");
  }
  return problems;
}
