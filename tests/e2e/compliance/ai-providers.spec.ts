import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { expect, test } from "@playwright/test";

import { MOCK_PROVIDER_OPT_IN, MOCK_PROVIDER_REASON, mockProviderSkipReason } from "../helpers/assistant";
import { PROJECT_ROOT, isPatternSource, listCommittableFiles, readTextFile, stripComments } from "../helpers/project-files";

/**
 * CMP-13 — agent test runs never reach a real AI provider (AGENTS.md rule 2). `.env.local` holds the
 * owner's real AI key, and every server started in this folder reads it. The web server Playwright
 * starts sets every provider key to a space: that overrides the file, and the assistant reads it as
 * no key. The assistant specs that need a provider run only with the explicit opt-in E2E_AI_MOCK=1,
 * which says the server was built and started with the local mock provider (TEST_PLAN §4.24).
 * Offline: no server and no network; the config is evaluated in a child process.
 */

const readProjectFile = (file: string) => readFileSync(path.join(PROJECT_ROOT, file), "utf8");

/**
 * Provider keys the assistant reads (`AssistantEnvSchema` in src/server/assistant/config.ts), except
 * the custom provider's: the specs reach the local mock through that one.
 */
function providerKeys(): string[] {
  const source = stripComments(readProjectFile("src/server/assistant/config.ts"));
  const schema = /AssistantEnvSchema\s*=\s*z\.object\(\{([\s\S]*?)\}\)/.exec(source)?.[1] ?? "";
  return [...schema.matchAll(/^\s*([A-Z][A-Z0-9_]*_API_KEY)\s*:/gm)]
    .map((match) => match[1] ?? "")
    .filter((key) => key !== "AI_CUSTOM_API_KEY");
}

/**
 * The web server's environment as `playwright.config.ts` computes it when the caller's shell sets
 * every given key: evaluated in a child process (tsx), so a value taken from the shell can't hide
 * behind this runner's own environment, which has no keys.
 */
function webServerEnvWithShellKeys(keys: readonly string[]): Record<string, string> {
  const config = pathToFileURL(path.join(PROJECT_ROOT, "playwright.config.ts")).href;
  const script = `import(${JSON.stringify(config)}).then(({ WEB_SERVER }) => process.stdout.write(JSON.stringify(WEB_SERVER.env)))`;
  const output = execFileSync(process.execPath, [path.join(PROJECT_ROOT, "node_modules", "tsx", "dist", "cli.mjs"), "-e", script], {
    cwd: PROJECT_ROOT,
    encoding: "utf8",
    env: { ...process.env, E2E_SKIP_SERVER: "1", ...Object.fromEntries(keys.map((key) => [key, `sentinel-from-the-shell-${key}`])) },
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 60_000,
  });
  return JSON.parse(output) as Record<string, string>;
}

/**
 * Problems of one spec: the server's own answer may turn provider checks off (AST-16's "not
 * configured" checks), never on; a spec that uses the assistant goes through the E2E_AI_MOCK gate.
 */
function assistantGateProblems(file: string, source: string): string[] {
  const code = stripComments(source);
  const problems: string[] = [];
  for (const match of code.matchAll(/assistantConfigured\(/g)) {
    const before = code.slice(Math.max(0, (match.index ?? 0) - 40), match.index);
    if (!/test\.skip\(\s*await\s+$/.test(before)) {
      problems.push(`${file}: runs checks because the server reports a provider — use requireMockProvider()`);
    }
  }
  const usesAssistant = /["'`]\/api\/assistant|toolbar-(?:more-)?assistant|helpers\/assistant["']/.test(code);
  if (usesAssistant && !/\b(?:requireMockProvider|skipUnlessMockProvider)\(/.test(code)) {
    problems.push(`${file}: uses the assistant without the E2E_AI_MOCK gate (requireMockProvider / skipUnlessMockProvider)`);
  }
  return problems;
}

test.describe("CMP-13 AI providers stay out of agent test runs", () => {
  test("the web server Playwright starts sets every AI provider key to a space @p0", () => {
    const keys = providerKeys();
    expect(keys, "provider keys read by src/server/assistant/config.ts").toEqual(
      expect.arrayContaining(["GEMINI_API_KEY", "OPENROUTER_API_KEY", "GROQ_API_KEY"]),
    );
    const env = webServerEnvWithShellKeys(keys);
    expect(
      keys.filter((key) => !/^\s+$/.test(env[key] ?? "")),
      "provider keys the web server environment does not set to a space when the shell has one",
    ).toEqual([]);
    const config = stripComments(readProjectFile("playwright.config.ts"));
    expect(config, "Playwright starts the checked server").toMatch(
      /webServer:\s*RUNTIME\.startServer\s*\?\s*WEB_SERVER\s*:\s*undefined/,
    );
  });

  test("the assistant specs that need a provider run only with the opt-in E2E_AI_MOCK=1 @p0", () => {
    expect(MOCK_PROVIDER_OPT_IN).toBe("E2E_AI_MOCK");
    const local = "http://localhost:3100";
    expect(mockProviderSkipReason({}, local), "without the opt-in").toBe(MOCK_PROVIDER_REASON);
    for (const value of ["", "0", "true", "yes", " 1"]) {
      expect(mockProviderSkipReason({ E2E_AI_MOCK: value }, local), `E2E_AI_MOCK=${JSON.stringify(value)}`).toBe(
        MOCK_PROVIDER_REASON,
      );
    }
    expect(mockProviderSkipReason({ E2E_AI_MOCK: "1" }, local)).toBeNull();
    expect(() => mockProviderSkipReason({ E2E_AI_MOCK: "1" }, "http://localhost:3000"), "the owner's server").toThrow(
      /owner's server/,
    );

    // The gate decides before the server is asked anything.
    const helper = stripComments(readProjectFile("tests/e2e/helpers/assistant.ts"));
    expect(helper).toMatch(
      /export function skipUnlessMockProvider\(\): void \{\s*const reason = mockProviderSkipReason\(\);\s*test\.skip\(reason !== null/,
    );
    expect(helper).toMatch(
      /export async function requireMockProvider\([^)]*\): Promise<void> \{\s*skipUnlessMockProvider\(\);/,
    );
  });

  test("no spec runs assistant checks only because the server reports a provider @p0", async ({}, testInfo) => {
    const specs = listCommittableFiles().filter(
      (file) => file.path.startsWith("tests/e2e/") && file.path.endsWith(".spec.ts") && !isPatternSource(file),
    );
    const gated = specs.filter((file) => /\b(?:requireMockProvider|skipUnlessMockProvider)\(/.test(readTextFile(file.path) ?? ""));
    testInfo.annotations.push({
      type: "info",
      description: `${specs.length} specs scanned; gated: ${gated.map((file) => file.path).join(", ") || "none"}`,
    });
    expect(gated.length, "the assistant specs use the gate").toBeGreaterThan(0);
    expect(specs.flatMap((file) => assistantGateProblems(file.path, readTextFile(file.path) ?? ""))).toEqual([]);

    // Negative controls: the incident's pattern, and an assistant spec without the gate.
    expect(
      assistantGateProblems(
        "control.spec.ts",
        'import { assistantConfigured } from "../helpers/assistant";\ntest.skip(!(await assistantConfigured(api)), "x");',
      ),
    ).toHaveLength(2);
    expect(assistantGateProblems("control.spec.ts", 'await api.raw("POST", "/api/assistant", { data });')).toHaveLength(1);
  });
});
