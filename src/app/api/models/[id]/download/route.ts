import { assertSameOriginRequest, jsonResponse, withSession } from "@/server/http";
import { getModelCloudService } from "@/server/model-cloud";

/**
 * `GET /api/models/:id/download` — counts the file against this month's download budgets and
 * returns a direct download URL plus a single-use fallback URL. Same-origin requests only: it
 * spends the account's budget.
 */
export const runtime = "nodejs";
export const maxDuration = 10;

export const GET = withSession<{ id: string }>(async (request, { session, params }) => {
  assertSameOriginRequest(request);
  return jsonResponse(await getModelCloudService(request).download(session.user, params.id));
});
