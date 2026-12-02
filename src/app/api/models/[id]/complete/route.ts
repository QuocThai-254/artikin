import { MODEL_CLOUD_MAX_REQUEST_BYTES } from "@/lib/model-cloud/contract";
import { jsonResponse, readJsonBody, withSession } from "@/server/http";
import { getModelCloudService } from "@/server/model-cloud";

/**
 * `POST /api/models/:id/complete` (body `{}`) — checks the uploaded file's size and marks the model
 * ready: `200`, `409 MODEL_UPLOAD_INCOMPLETE` (not there yet), `422 MODEL_SIZE_MISMATCH` (removed)
 * or `429 MODEL_COMPLETE_LIMIT_REACHED` (checked too often for one reservation).
 */
export const runtime = "nodejs";
export const maxDuration = 10;

export const POST = withSession<{ id: string }>(async (request, { session, params }) => {
  const service = getModelCloudService(request);
  await readJsonBody(request, { maxBytes: MODEL_CLOUD_MAX_REQUEST_BYTES, optional: true });
  return jsonResponse(await service.complete(session.user, params.id));
});
