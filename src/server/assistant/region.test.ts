import { describe, expect, it } from "vitest";

import { assertRegionAllowed, requestCountry } from "./region";

const headers = (values: Record<string, string>) => new Headers(values);
const VERCEL = { vercel: true, e2e: false };
const LOCAL = { vercel: false, e2e: false };
const E2E = { vercel: false, e2e: true };

describe("requestCountry", () => {
  it("trusts Vercel's header on Vercel only, and the test header in E2E builds only", () => {
    const both = headers({ "x-vercel-ip-country": "de", "x-artikin-test-country": "GB" });
    expect(requestCountry(both, VERCEL)).toBe("DE");
    expect(requestCountry(both, E2E)).toBe("GB");
    expect(requestCountry(both, LOCAL)).toBeNull();
    expect(requestCountry(headers({ "x-vercel-ip-country": "XYZ" }), VERCEL)).toBeNull();
  });
});

describe("assertRegionAllowed", () => {
  it("refuses the EEA, Switzerland and the UK while the restriction is on", () => {
    for (const country of ["DE", "FR", "IS", "LI", "NO", "CH", "GB"]) {
      expect(() => assertRegionAllowed(headers({ "x-vercel-ip-country": country }), true, VERCEL)).toThrow(
        expect.objectContaining({ status: 403, code: "AI_REGION_UNAVAILABLE" }),
      );
    }
  });

  it("allows other countries, unknown countries and everything when the restriction is off", () => {
    expect(() => assertRegionAllowed(headers({ "x-vercel-ip-country": "VN" }), true, VERCEL)).not.toThrow();
    expect(() => assertRegionAllowed(headers({}), true, VERCEL)).not.toThrow();
    expect(() => assertRegionAllowed(headers({ "x-artikin-test-country": "DE" }), true, LOCAL)).not.toThrow();
    expect(() => assertRegionAllowed(headers({ "x-vercel-ip-country": "DE" }), false, VERCEL)).not.toThrow();
  });
});
