import { RUNTIME } from "./fixtures/runtime";

/**
 * Warms up the server's database before the first test (TEST_PLAN §5.2). The readiness URL
 * (`/api/auth/ok`) never touches the database, and the first query opens PGlite: on a fresh data
 * directory that creates the database and runs the migrations (about 5 s on an idle machine, far
 * longer while the compliance scans run), so the first tests' sign-ups could pass their 15 s
 * timeout. One sign-in with an unknown address (401 after a user lookup) opens it.
 */
export default async function globalSetup(): Promise<void> {
  if (!RUNTIME.startServer && !RUNTIME.external) return;
  const response = await fetch(`${RUNTIME.baseURL}/api/auth/sign-in/email`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: RUNTIME.baseURL,
      // Not one of the 10.x addresses the fixtures give tests (`nextClientIp`): no shared rate limit.
      "x-forwarded-for": "192.0.2.10",
    },
    body: JSON.stringify({ email: "warm-up@example.com", password: "warm-up-password-0" }),
    signal: AbortSignal.timeout(120_000),
  });
  await response.text();
}
