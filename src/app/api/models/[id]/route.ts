import { noContentResponse, withSession } from "@/server/http";
import { getModelCloudService } from "@/server/model-cloud";

/** `DELETE /api/models/:id` — removes the file and its row; `204` also when there is nothing to delete. */
export const runtime = "nodejs";
export const maxDuration = 10;

export const DELETE = withSession<{ id: string }>(async (request, { session, params }) => {
  await getModelCloudService(request).remove(session.user, params.id);
  return noContentResponse();
});
