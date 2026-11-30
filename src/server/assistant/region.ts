import "server-only";

import { AssistantRegionError } from "../errors";

/**
 * Region rule of the free AI tiers (Gemini's terms): the assistant is not offered in the EEA
 * (EU 27 + Iceland, Liechtenstein, Norway), Switzerland or the UK while `AI_REGION_RESTRICTION`
 * is on (default). The country comes from Vercel's `x-vercel-ip-country`, trusted only on Vercel;
 * local servers have no such header and are allowed. E2E builds (`NEXT_PUBLIC_E2E=1`, never on
 * Vercel) may simulate a country with `x-artikin-test-country`.
 */
export const AI_RESTRICTED_COUNTRIES: ReadonlySet<string> = new Set([
  // EU 27
  "AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT",
  "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE",
  // rest of the EEA, Switzerland, United Kingdom
  "IS", "LI", "NO", "CH", "GB",
]);

export interface RegionContext {
  /** Running on Vercel (`VERCEL=1`): the platform sets `x-vercel-ip-country`. */
  vercel: boolean;
  /** An E2E build: honor `x-artikin-test-country`. */
  e2e: boolean;
}

const DEFAULT_CONTEXT: RegionContext = {
  vercel: process.env.VERCEL === "1",
  // Inlined at build time (next.config.ts `env`): "0" in every production build.
  e2e: process.env.NEXT_PUBLIC_E2E === "1",
};

/** ISO 3166-1 alpha-2 country of the request, when known. */
export function requestCountry(headers: Headers, context: RegionContext = DEFAULT_CONTEXT): string | null {
  const header = context.vercel ? "x-vercel-ip-country" : context.e2e ? "x-artikin-test-country" : null;
  const value = header ? headers.get(header)?.trim().toUpperCase() : undefined;
  return value && /^[A-Z]{2}$/.test(value) ? value : null;
}

export function assertRegionAllowed(headers: Headers, restricted: boolean, context: RegionContext = DEFAULT_CONTEXT): void {
  if (!restricted) return;
  const country = requestCountry(headers, context);
  if (country && AI_RESTRICTED_COUNTRIES.has(country)) throw new AssistantRegionError();
}
