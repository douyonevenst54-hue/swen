import { describe, expect, it } from "vitest";
import { seedRefusal } from "../src/lib/seed-guard";

describe("seed guard", () => {
  const base = { nodeEnv: "development", force: false, seedName: "Lopital Demo", facilityNames: [] as string[] };
  it("seeds an empty database and re-seeds a demo-only one", () => {
    expect(seedRefusal(base)).toBeNull();
    expect(seedRefusal({ ...base, facilityNames: ["Lopital Demo"] })).toBeNull();
  });
  it("refuses in production", () => {
    expect(seedRefusal({ ...base, nodeEnv: "production" })).toMatch(/NODE_ENV is production/);
  });
  it("refuses when another facility exists, naming it", () => {
    expect(seedRefusal({ ...base, facilityNames: ["Lopital Demo", "Klinik Sen Mak"] })).toMatch(/Klinik Sen Mak/);
  });
  it("--force overrides both", () => {
    expect(seedRefusal({ ...base, nodeEnv: "production", force: true, facilityNames: ["Klinik Sen Mak"] })).toBeNull();
  });
});
