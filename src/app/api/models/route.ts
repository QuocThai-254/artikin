import { MODEL_CLOUD_MAX_REQUEST_BYTES } from "@/lib/model-cloud/contract";
import { jsonResponse, readJsonBody, withSession } from "@/server/http";
import { getModelCloudService } from "@/server/model-cloud";

/**
 * Model cloud library API (ADR-073, ARCHITECTURE §12): `GET` the account's library (or
 * `{ enabled: false }`) · `POST` reserve an upload — `200` when the model is already there, `201`
 * with a direct upload instruction otherwise.
 */
export const runtime = "nodejs";
// Free-tier guard (FT-03): requests finish in well under a second; never bill a hung one.
export const maxDuration = 10;

export const GET = withSession(async (request, { session }) => {
  return jsonResponse(await getModelCloudService(request).library(session.user));
});

export const POST = withSession(async (request, { session }) => {
  const service = getModelCloudService(request);
  const body = await readJsonBody(request, { maxBytes: MODEL_CLOUD_MAX_REQUEST_BYTES });
  const result = await service.reserve(session.user, body);
  return jsonResponse(result, result.status === "ready" ? 200 : 201);
});
