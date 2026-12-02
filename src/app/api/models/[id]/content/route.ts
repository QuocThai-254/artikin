import { MODEL_CLOUD_CONTENT_TYPE } from "@/lib/model-cloud/contract";
import { assertSameOriginRequest, withSession } from "@/server/http";
import { getModelCloudService } from "@/server/model-cloud";

/**
 * `GET /api/models/:id/content?ticket=…` — the download fallback: streams the stored file through
 * the site for browsers where the direct URL fails. The ticket comes from the latest
 * `GET /api/models/:id/download` (already counted), works once and expires 15 minutes after it
 * (the direct URL after two). Streamed responses aren't held to Vercel's 4.5 MB body limit.
 */
export const runtime = "nodejs";
// A 200 MB file on a slow connection takes a while.
export const maxDuration = 300;

export const GET = withSession<{ id: string }>(async (request, { session, params }) => {
  assertSameOriginRequest(request);
  const ticket = new URL(request.url).searchParams.get("ticket") ?? "";
  const { body, size } = await getModelCloudService(request).openFallback(session.user, params.id, ticket);
  return new Response(body, {
    status: 200,
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": MODEL_CLOUD_CONTENT_TYPE,
      "Content-Length": String(size),
    },
  });
});
