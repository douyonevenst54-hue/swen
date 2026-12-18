/**
 * The demo seed creates staff with known PINs (111111 …). It must never touch
 * a database with real patients. It refuses when:
 * - NODE_ENV is "production", or
 * - the database holds any facility other than the demo one it would create
 *   (re-running on a demo-only database is fine: the seed only adds what is missing).
 * `--force` overrides both, for a deliberate demo on a production build.
 */
export function seedRefusal(opts: { nodeEnv: string | undefined; force: boolean; seedName: string; facilityNames: string[] }): string | null {
  if (opts.force) return null;
  if (opts.nodeEnv === "production") {
    return "Refusing to seed demo data: NODE_ENV is production. The seed creates staff with known PINs. Pass --force only if this database is a demo.";
  }
  const others = opts.facilityNames.filter((n) => n !== opts.seedName);
  if (others.length) {
    return `Refusing to seed demo data: this database already has other facilities (${others.slice(0, 3).join(", ")}${others.length > 3 ? ", …" : ""}). The seed creates staff with known PINs. Pass --force only if this database is a demo.`;
  }
  return null;
}
