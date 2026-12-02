import { randomBytes } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { AuthSession } from "@/lib/auth/auth";
import { modelUsage, user, userModel } from "@/lib/db/schema";
import { createTestDb, type TestDatabase } from "@/lib/db/test-utils";
import type { ModelDownloadResponse, ReserveModelResponse } from "@/lib/model-cloud/contract";
import { MODEL_CLOUD_TEST_HEADER } from "@/lib/model-cloud/testing";
import { resetModelCloudConfigForTests } from "@/server/model-cloud/config";

// The handlers read the session through `@/lib/auth/session` and the database through `@/lib/db`;
// both are replaced so the real handlers and the local storage adapter run end to end.
const state = vi.hoisted(() => ({ db: undefined as unknown, userId: null as string | null }));

vi.mock("@/lib/auth/session", () => {
  const getSession = async () =>
    state.userId
      ? ({
          user: { id: state.userId, name: "Test User", email: `${state.userId}@example.com` },
          session: { id: `session_${state.userId}`, userId: state.userId },
        } as unknown as AuthSession)
      : null;
  return { getSession, getRouteSession: async () => ({ session: await getSession(), setCookies: [] }) };
});

vi.mock("@/lib/db", () => ({
  get db() {
    return state.db;
  },
}));

// Local and test paths must never load the Vercel Blob SDK (it may run the Vercel CLI).
vi.mock("@vercel/blob", () => {
  throw new Error("The Vercel Blob SDK must not be loaded outside Vercel");
});

const DIR = path.join(".data", `vitest-model-api-${process.pid}-${randomBytes(4).toString("hex")}`);
const ORIGIN = "http://localhost:3003";
const ID = "e1".repeat(32);
const BYTES = new Uint8Array([103, 108, 84, 70, 2, 0]);

const collection = await import("./route");
const item = await import("./[id]/route");
const complete = await import("./[id]/complete/route");
const download = await import("./[id]/download/route");
const content = await import("./[id]/content/route");
const localStorageRoute = await import("../model-storage/route");

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const noParams = { params: Promise.resolve({}) };

function request(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Request {
  const json = method === "POST";
  const encoded = body === undefined ? undefined : body instanceof Uint8Array || typeof body === "string" ? body : JSON.stringify(body);
  return new Request(url.startsWith("/") ? `${ORIGIN}${url}` : url, {
    method,
    headers: json ? { "content-type": "application/json", ...headers } : headers,
    ...(encoded === undefined ? {} : { body: encoded as BodyInit }),
  });
}

async function json<T = Record<string, unknown>>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

const api = {
  library: (headers?: Record<string, string>) => collection.GET(request("GET", "/api/models", undefined, headers), noParams),
  reserve: (body: unknown, headers?: Record<string, string>) => collection.POST(request("POST", "/api/models", body, headers), noParams),
  complete: (id: string) => complete.POST(request("POST", `/api/models/${id}/complete`, {}), ctx(id)),
  download: (id: string, site = "same-origin") =>
    download.GET(request("GET", `/api/models/${id}/download`, undefined, { "sec-fetch-site": site }), ctx(id)),
  content: (id: string, fallbackUrl: string) => content.GET(request("GET", fallbackUrl, undefined, { "sec-fetch-site": "same-origin" }), ctx(id)),
  remove: (id: string) => item.DELETE(request("DELETE", `/api/models/${id}`), ctx(id)),
};

const MODEL = { id: ID, name: "Hero.vrm", format: "vrm", size: BYTES.byteLength };

describe("/api/models route handlers", () => {
  let testDb: TestDatabase;

  beforeAll(async () => {
    vi.stubEnv("MODEL_STORAGE", "local");
    vi.stubEnv("MODEL_STORAGE_DIR", DIR);
    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-for-the-model-api");
    vi.stubEnv("NEXT_PUBLIC_E2E", "");
    resetModelCloudConfigForTests();
    testDb = await createTestDb();
    state.db = testDb.db;
    for (const id of ["owner", "stranger"]) await testDb.db.insert(user).values({ id, name: id, email: `${id}@example.com` });
  });

  afterAll(async () => {
    await testDb.close();
    await rm(DIR, { recursive: true, force: true });
    vi.unstubAllEnvs();
    resetModelCloudConfigForTests();
  });

  beforeEach(async () => {
    state.userId = "owner";
    await testDb.db.delete(userModel);
    await testDb.db.delete(modelUsage);
  });

  it("answers 401 without a session, on every method", async () => {
    state.userId = null;
    for (const response of [
      await api.library(),
      await api.reserve(MODEL),
      await api.complete(ID),
      await api.download(ID),
      await api.content(ID, `/api/models/${ID}/content?ticket=x`),
      await api.remove(ID),
    ]) {
      expect(response.status).toBe(401);
      expect((await json(response)).error).toMatchObject({ code: "UNAUTHORIZED" });
    }
  });

  it("uploads, completes, downloads and deletes a model through the local adapter", async () => {
    const empty = await api.library();
    expect(empty.headers.get("cache-control")).toBe("private, no-store");
    expect(await json(empty)).toMatchObject({ enabled: true, models: [], usage: { models: 0 }, limits: { models: 5 } });

    const form = await collection.POST(
      new Request(`${ORIGIN}/api/models`, { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify(MODEL) }),
      noParams,
    );
    expect(form.status).toBe(400);
    const huge = await api.reserve({ ...MODEL, padding: "x".repeat(5 * 1024) });
    expect(huge.status).toBe(413);
    expect((await json(huge)).error).toMatchObject({ code: "PAYLOAD_TOO_LARGE", details: { field: "body" } });

    const reserved = await api.reserve(MODEL);
    expect(reserved.status).toBe(201);
    const { upload } = await json<Extract<ReserveModelResponse, { status: "upload" }>>(reserved);
    expect(upload.url.startsWith("/api/model-storage?op=put&")).toBe(true);

    const put = await localStorageRoute.PUT(request("PUT", upload.url, BYTES, upload.headers));
    expect(put.status).toBe(200);
    expect((await localStorageRoute.PUT(request("PUT", upload.url, BYTES, upload.headers))).status).toBe(409);

    const completed = await api.complete(ID);
    expect(completed.status).toBe(200);
    const { model } = await json<{ model: { id: string; size: number } }>(completed);
    expect(model).toMatchObject({ id: ID, name: "Hero.vrm", format: "vrm", size: BYTES.byteLength });
    expect(await json(await api.reserve(MODEL))).toEqual({ status: "ready", model });

    const crossSite = await api.download(ID, "cross-site");
    expect(crossSite.status).toBe(403);
    expect((await json(crossSite)).error).toMatchObject({ code: "FORBIDDEN" });
    const handedOut = await api.download(ID);
    expect(handedOut.status).toBe(200);
    const link = await json<ModelDownloadResponse>(handedOut);
    expect(link.url.startsWith("/api/model-storage?op=get&")).toBe(true);

    const direct = await localStorageRoute.GET(request("GET", link.url));
    expect(new Uint8Array(await direct.arrayBuffer())).toEqual(BYTES);
    const fallback = await api.content(ID, link.fallbackUrl);
    expect(fallback.status).toBe(200);
    expect(fallback.headers.get("content-type")).toBe("model/gltf-binary");
    expect(fallback.headers.get("content-length")).toBe(String(BYTES.byteLength));
    expect(new Uint8Array(await fallback.arrayBuffer())).toEqual(BYTES);
    expect((await api.content(ID, link.fallbackUrl)).status).toBe(404);

    expect((await api.remove(ID)).status).toBe(204);
    // Its upload instruction could still store a file, so the deleted model keeps counting for now.
    expect(await json(await api.library())).toMatchObject({
      models: [],
      usage: { models: 1, bytes: BYTES.byteLength, uploadsThisMonth: 1, downloadBytesThisMonth: 6 },
    });
    expect((await localStorageRoute.GET(request("GET", link.url))).status).toBe(404);
    expect((await api.remove(ID)).status).toBe(204);
  });

  it("keeps another account's model private", async () => {
    const { upload } = await json<Extract<ReserveModelResponse, { status: "upload" }>>(await api.reserve(MODEL));
    await localStorageRoute.PUT(request("PUT", upload.url, BYTES, upload.headers));
    await api.complete(ID);

    state.userId = "stranger";
    expect(await json(await api.library())).toMatchObject({ models: [] });
    expect((await api.download(ID)).status).toBe(404);
    expect((await api.complete(ID)).status).toBe(404);
    expect((await api.remove(ID)).status).toBe(204);
    state.userId = "owner";
    expect(await json(await api.library())).toMatchObject({ models: [{ id: ID }] });
    expect((await api.remove(ID)).status).toBe(204);
  });

  it("applies the E2E override header only in E2E builds", async () => {
    const off = { [MODEL_CLOUD_TEST_HEADER]: JSON.stringify({ storage: "off" }) };
    expect(await json(await api.library(off))).toMatchObject({ enabled: true });

    vi.stubEnv("NEXT_PUBLIC_E2E", "1");
    try {
      expect(await json(await api.library(off))).toEqual({ enabled: false });
      const notConfigured = await api.reserve(MODEL, off);
      expect(notConfigured.status).toBe(503);
      expect((await json(notConfigured)).error).toMatchObject({ code: "MODEL_STORAGE_NOT_CONFIGURED" });
      const notAllowed = await api.reserve(MODEL, { [MODEL_CLOUD_TEST_HEADER]: JSON.stringify({ allowedEmails: ["someone@example.com"] }) });
      expect(notAllowed.status).toBe(403);
      expect((await json(notAllowed)).error).toMatchObject({ code: "MODEL_CLOUD_NOT_ALLOWED" });
      expect((await api.library({ [MODEL_CLOUD_TEST_HEADER]: "{" })).status).toBe(400);
    } finally {
      vi.stubEnv("NEXT_PUBLIC_E2E", "");
    }
  });
});
