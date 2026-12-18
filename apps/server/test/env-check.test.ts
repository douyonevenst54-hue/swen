import { describe, expect, it } from "vitest";
import { ADMIN_PASSWORD_PLACEHOLDER, envProblems } from "../src/lib/env-check";

const good = {
  DATABASE_URL: "postgresql://u:p@h/db",
  ADMIN_PASSWORD: "a-long-enough-pass",
  SESSION_SECRET: "s".repeat(32),
  KEY_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
};

describe("envProblems", () => {
  it("accepts good settings", () => {
    expect(envProblems(good)).toEqual([]);
    expect(envProblems({ ...good, STAFF_SESSION_DAYS: "7" })).toEqual([]);
  });
  it("lists every missing setting", () => {
    expect(envProblems({})).toHaveLength(4);
  });
  it("rejects the example and short admin passwords", () => {
    expect(envProblems({ ...good, ADMIN_PASSWORD: ADMIN_PASSWORD_PLACEHOLDER })[0]).toMatch(/example value/);
    expect(envProblems({ ...good, ADMIN_PASSWORD: "short-pass1" })[0]).toMatch(/at least 12/);
  });
  it("rejects short session secrets, wrong-size keys and bad session days", () => {
    expect(envProblems({ ...good, SESSION_SECRET: "x".repeat(31) })).toHaveLength(1);
    expect(envProblems({ ...good, KEY_ENCRYPTION_KEY: Buffer.alloc(16).toString("base64") })).toHaveLength(1);
    expect(envProblems({ ...good, STAFF_SESSION_DAYS: "-1" })).toHaveLength(1);
  });
  it("never repeats a value in its messages", () => {
    const secret = "short-pass1";
    expect(envProblems({ ...good, ADMIN_PASSWORD: secret }).join(" ")).not.toContain(secret);
  });
});
