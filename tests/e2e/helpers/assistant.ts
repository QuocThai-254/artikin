import { readFileSync } from "node:fs";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";

import { test } from "@playwright/test";

import type { ArtikinApi } from "../fixtures/api-client";
import { RUNTIME } from "../fixtures/runtime";

import { PROJECT_ROOT } from "./project-files";

/**
 * Helpers of the AI assistant specs (PROJECT F16, TEST_PLAN §4.24). The specs never reach a real
 * AI provider. Every spec that needs one runs only with the explicit opt-in `E2E_AI_MOCK=1`
 * (`requireMockProvider`, `skipUnlessMockProvider`). The opt-in says the server under test was built
 * and started with the local mock provider (`node tests/e2e/mock-llm/server.mjs`, environment in
 * TEST_PLAN §4.24). Without it those specs skip. The "not configured" checks run without it (AST-01
 * always, AST-16 on a server without a provider).
 */

/** Whether the server under test has an AI provider (asked with a signed-in API client). */
export async function assistantConfigured(api: ArtikinApi): Promise<boolean> {
  const response = await api.raw("GET", "/api/assistant");
  if (response.status() === 200) return true;
  const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
  if (response.status() === 503 && body?.error?.code === "AI_NOT_CONFIGURED") return false;
  throw new Error(`GET /api/assistant answered ${response.status()}`);
}

/** Opt-in for the specs that need an AI provider: `E2E_AI_MOCK=1` (CMP-13). */
export const MOCK_PROVIDER_OPT_IN = "E2E_AI_MOCK";

/** The owner's own server (`npm run start -- -p 3000`, docs/handoff/README.md) has the real AI key. */
const OWNER_SERVER_PORT = "3000";

export const MOCK_PROVIDER_REASON =
  "Needs E2E_AI_MOCK=1 and a server built and started with the local mock AI provider (TEST_PLAN §4.24); a server started outside the harness reads the owner's real AI key from .env.local";

/**
 * Why the specs that need an AI provider skip here, or `null` when the operator opted in (CMP-13).
 * The server's own answer is not enough: one started outside the harness reads the owner's real
 * key from `.env.local` and reports itself configured (AGENTS.md rule 2). Throws when the opt-in
 * points at the owner's server on :3000.
 */
export function mockProviderSkipReason(
  env: Readonly<Record<string, string | undefined>> = process.env,
  baseURL: string = RUNTIME.baseURL,
): string | null {
  if (env[MOCK_PROVIDER_OPT_IN] !== "1") return MOCK_PROVIDER_REASON;
  if (new URL(baseURL).port === OWNER_SERVER_PORT) {
    throw new Error(
      `${MOCK_PROVIDER_OPT_IN}=1 targets ${baseURL}, the owner's server with the real AI key: test your own server started with the mock provider (TEST_PLAN §4.24)`,
    );
  }
  return null;
}

/** Skips the current test unless the operator opted in, without a request to the server (guests' UI). */
export function skipUnlessMockProvider(): void {
  const reason = mockProviderSkipReason();
  test.skip(reason !== null, reason ?? "");
}

/**
 * For specs that send requests an AI provider would answer. Skips without the opt-in, before any
 * request to the assistant. With the opt-in, a server without a provider is a broken setup and fails.
 */
export async function requireMockProvider(api: ArtikinApi): Promise<void> {
  skipUnlessMockProvider();
  if (!(await assistantConfigured(api))) {
    throw new Error(
      `${MOCK_PROVIDER_OPT_IN}=1, but the server answers 503 AI_NOT_CONFIGURED: build and start it with the mock provider's environment (TEST_PLAN §4.24)`,
    );
  }
}

/**
 * Fake own Gemini keys the mock provider knows (`tests/e2e/mock-llm/server.mjs`): accepted, refused
 * like a bad Gemini key, and rate-limited. Never real keys.
 */
export const OWN_KEYS = {
  valid: "test-own-key-valid-0123456789abcdefghijklmn",
  invalid: "test-own-key-invalid-0123456789abcdefghijkl",
  limited: "test-own-key-limited-0123456789abcdefghijk",
} as const;

/** A valid PNG (solid RGB color) of this size, e.g. as an assistant photo. */
export function solidPng(width: number, height: number, rgb: [number, number, number] = [200, 190, 175]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) row.set(rgb, 1 + x * 3);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function pngDataUrl(png: Buffer): string {
  return `data:image/png;base64,${png.toString("base64")}`;
}

/** The mock provider's scripted T-pose keypoints (0–1000 image coordinates). */
export const MOCK_T_POSE = JSON.parse(readFileSync(path.join(PROJECT_ROOT, "tests", "e2e", "mock-llm", "t-pose.json"), "utf8")) as Record<
  string,
  [number, number]
>;
