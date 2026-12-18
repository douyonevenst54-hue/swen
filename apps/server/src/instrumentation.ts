import { envProblems } from "./lib/env-check";

/** Runs once when the server starts: refuse to serve with missing or weak secrets. */
export function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const problems = envProblems(process.env);
  if (problems.length) {
    const msg = `Swen cannot start; fix these settings (see apps/server/.env.example):\n- ${problems.join("\n- ")}`;
    console.error(msg);
    throw new Error(msg);
  }
}
