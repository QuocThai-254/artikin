import { NotFoundError } from "@/server/errors";
import { discardRequestBody, errorResponse } from "@/server/http";
import { getLocalModelStorage } from "@/server/model-cloud";

/**
 * The local model storage adapter's signed upload (`PUT`) and download (`GET`) URLs (ADR-073):
 * development and E2E only (`MODEL_STORAGE=local`, never on Vercel); `404` everywhere else. The
 * HMAC signature in the URL is the authorization, like a presigned Blob URL — no session needed.
 */
export const runtime = "nodejs";
// Answers 404 at once wherever it is deployed; `next start` doesn't apply this limit locally.
export const maxDuration = 10;

async function serve(request: Request): Promise<Response> {
  const storage = getLocalModelStorage();
  if (storage) return storage.handle(request);
  await discardRequestBody(request);
  return errorResponse(new NotFoundError("Not found."));
}

export const PUT = serve;
export const GET = serve;
