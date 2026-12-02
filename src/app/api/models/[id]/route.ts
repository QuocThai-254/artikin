import { noContentResponse, withSession } from "@/server/http";
import { getModelCloudService } from "@/server/model-cloud";

/**
 * `DELETE /api/models/:id` — removes the file and the model from the list; `204` also when there
 * is nothing to delete. While the model's upload instruction could still store a file, its row
 * stays hidden and counted until then (ADR-073).
 */
export const runtime = "nodejs";
export const maxDuration = 10;

export const DELETE = withSession<{ id: string }>(async (request, { session, params }) => {
  await getModelCloudService(request).remove(session.user, params.id);
  return noContentResponse();
});
