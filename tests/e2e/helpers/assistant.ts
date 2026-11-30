import { readFileSync } from "node:fs";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";

import type { ArtikinApi } from "../fixtures/api-client";

import { PROJECT_ROOT } from "./project-files";

/**
 * Helpers of the AI assistant specs (PROJECT F16, TEST_PLAN §4.24). The specs never reach a real
 * AI provider: they run against a server built and started with the local mock provider
 * (`node tests/e2e/mock-llm/server.mjs`, see TEST_PLAN §4.24 for the environment). Without an AI
 * provider the assistant answers `503 AI_NOT_CONFIGURED` and these specs skip themselves, except
 * the "not configured" checks.
 */

/** Whether the server under test has an AI provider (asked with a signed-in API client). */
export async function assistantConfigured(api: ArtikinApi): Promise<boolean> {
  const response = await api.raw("GET", "/api/assistant");
  if (response.status() === 200) return true;
  const body = (await response.json().catch(() => null)) as { error?: { code?: string } } | null;
  if (response.status() === 503 && body?.error?.code === "AI_NOT_CONFIGURED") return false;
  throw new Error(`GET /api/assistant answered ${response.status()}`);
}

export const NOT_CONFIGURED_REASON =
  "Needs a server built and started with the mock AI provider (TEST_PLAN §4.24: AI_CUSTOM_BASE_URL=http://localhost:3015/v1 …)";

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
