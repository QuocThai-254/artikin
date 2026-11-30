import { ASSISTANT_LIMITS, type AssistantUsage } from "@/features/assistant/contract";
import { readOwnKey } from "@/server/assistant/own-key";
import { readAssistantUsage } from "@/server/assistant/quota";
import { assertRegionAllowed } from "@/server/assistant/region";
import { askAssistant, getAssistantDeps } from "@/server/assistant/service";
import { AssistantNotConfiguredError } from "@/server/errors";
import { jsonResponse, readJsonBody, withSession } from "@/server/http";

/**
 * AI assistant API (PROJECT F16, ARCHITECTURE §9.13, §12): `POST` one message (and optionally a
 * photo) → the pre-filter and the supervisor admit usage questions (guide agent) and photos to
 * turn into poses (pose agent); everything else gets the fixed refusal. Signed-in users only;
 * daily quotas per user and site; nothing is stored but the counters. An `X-Artikin-AI-Key`
 * header runs the request on the user's own Gemini key (used for this request only).
 */
export const runtime = "nodejs";
// A vision call can take a while; the service starts no model call after 55 s.
export const maxDuration = 60;

/** E2E builds (never on Vercel) tell tests why a request was refused; production never does. */
const E2E = process.env.NEXT_PUBLIC_E2E === "1";

export const POST = withSession(async (request, { session }) => {
  const deps = getAssistantDeps();
  if (!deps.config.enabled) throw new AssistantNotConfiguredError();
  assertRegionAllowed(request.headers, deps.config.regionRestriction);
  const ownKey = readOwnKey(request.headers);
  const body = await readJsonBody(request, { maxBytes: ASSISTANT_LIMITS.requestBytes });
  let refusal: string | undefined;
  const response = jsonResponse(
    await askAssistant(session.user.id, body, {
      ...deps,
      ...(ownKey ? { ownKey } : {}),
      onRefusal: (reason) => {
        refusal = reason;
      },
    }),
  );
  if (E2E && refusal) response.headers.set("x-artikin-refusal", refusal);
  return response;
});

/** `GET` → `{ usage }`: today's counters, so the panel can show what is left before a message. */
export const GET = withSession(async (request, { session }) => {
  const deps = getAssistantDeps();
  if (!deps.config.enabled) throw new AssistantNotConfiguredError();
  assertRegionAllowed(request.headers, deps.config.regionRestriction);
  const usage: AssistantUsage = await readAssistantUsage(deps.db, session.user.id, deps.config.limits);
  return jsonResponse({ usage });
});
