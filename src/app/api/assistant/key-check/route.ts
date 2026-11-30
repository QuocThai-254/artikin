import { checkOwnKey, readOwnKey } from "@/server/assistant/own-key";
import { assertRegionAllowed } from "@/server/assistant/region";
import { getAssistantDeps } from "@/server/assistant/service";
import { AssistantNotConfiguredError, ValidationError } from "@/server/errors";
import { jsonResponse, readJsonBody, withSession } from "@/server/http";

/**
 * `POST /api/assistant/key-check` (ARCHITECTURE §9.13 "Own key", §12): checks the user's own
 * Gemini key from the `X-Artikin-AI-Key` header before the panel saves it, by listing Gemini's
 * models with it — `{ ok: true, limited }`, or 400 `AI_USER_KEY_INVALID`. Signed-in users only,
 * 10 checks per user and hour; the key is never stored, logged or returned. The body is an empty
 * JSON object (the JSON content type keeps cross-site form posts out).
 */
export const runtime = "nodejs";
export const maxDuration = 15;

export const POST = withSession(async (request, { session }) => {
  const deps = getAssistantDeps();
  if (!deps.config.enabled || !deps.config.ownKeyEnabled) {
    throw new AssistantNotConfiguredError("Using your own key isn't set up on this site.");
  }
  assertRegionAllowed(request.headers, deps.config.regionRestriction);
  await readJsonBody(request, { maxBytes: 1024, optional: true });
  const key = readOwnKey(request.headers);
  if (!key) throw new ValidationError("Enter your Gemini API key.");
  return jsonResponse(await checkOwnKey(session.user.id, key, deps));
});
