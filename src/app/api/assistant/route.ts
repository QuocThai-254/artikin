import { ASSISTANT_LIMITS, type AssistantUsage } from "@/features/assistant/contract";
import { readAssistantUsage } from "@/server/assistant/quota";
import { assertRegionAllowed } from "@/server/assistant/region";
import { askAssistant, getAssistantDeps } from "@/server/assistant/service";
import { AssistantNotConfiguredError } from "@/server/errors";
import { jsonResponse, readJsonBody, withSession } from "@/server/http";

/**
 * AI assistant API (PROJECT F16, ARCHITECTURE §9.13, §12): `POST` one message (and optionally a
 * photo) → the supervisor routes it to the guide agent, the pose agent or its own reply. Signed-in
 * users only; daily quotas per user and site; nothing is stored but the counters.
 */
export const runtime = "nodejs";
// A vision call can take a while; the service starts no model call after 55 s.
export const maxDuration = 60;

export const POST = withSession(async (request, { session }) => {
  const deps = getAssistantDeps();
  if (!deps.config.enabled) throw new AssistantNotConfiguredError();
  assertRegionAllowed(request.headers, deps.config.regionRestriction);
  const body = await readJsonBody(request, { maxBytes: ASSISTANT_LIMITS.requestBytes });
  return jsonResponse(await askAssistant(session.user.id, body, deps));
});

/** `GET` → `{ usage }`: today's counters, so the panel can show what is left before a message. */
export const GET = withSession(async (request, { session }) => {
  const deps = getAssistantDeps();
  if (!deps.config.enabled) throw new AssistantNotConfiguredError();
  assertRegionAllowed(request.headers, deps.config.regionRestriction);
  const usage: AssistantUsage = await readAssistantUsage(deps.db, session.user.id, deps.config.limits);
  return jsonResponse({ usage });
});
