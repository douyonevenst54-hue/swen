import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

/**
 * Next.js 16.0.0 through 16.4.4 have published security advisories (cache
 * disclosure across users, HttpOnly cookie exposure, cross-client response
 * injection), and `next build` refuses to run on them. Keep the dashboard,
 * which serves patient data, on a patched release.
 */
const MIN_NEXT = [16, 4, 5] as const;

function parse(version: string): number[] {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (!m) throw new Error(`Unrecognised version: ${version}`);
  return m.slice(1, 4).map(Number);
}

function atLeast(version: string, min: readonly number[]): boolean {
  const v = parse(version);
  for (let i = 0; i < min.length; i++) {
    if (v[i]! !== min[i]!) return v[i]! > min[i]!;
  }
  return true;
}

describe("dependency security floor", () => {
  it("compares versions correctly", () => {
    expect(atLeast("16.4.4", MIN_NEXT)).toBe(false);
    expect(atLeast("16.4.5", MIN_NEXT)).toBe(true);
    expect(atLeast("16.5.0", MIN_NEXT)).toBe(true);
    expect(atLeast("15.9.9", MIN_NEXT)).toBe(false);
  });

  it("installs a Next.js release without the known 16.x advisories", () => {
    const require = createRequire(import.meta.url);
    const pkg = JSON.parse(readFileSync(require.resolve("next/package.json"), "utf8")) as { version: string };
    expect(atLeast(pkg.version, MIN_NEXT), `next@${pkg.version} is below ${MIN_NEXT.join(".")}`).toBe(true);
  });

  it("declares a patched Next.js range in package.json", () => {
    const own = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { dependencies: Record<string, string> };
    const range = own.dependencies.next!.replace(/^[\^~]/, "");
    expect(atLeast(range, MIN_NEXT), `package.json allows next ${own.dependencies.next}`).toBe(true);
  });
});
