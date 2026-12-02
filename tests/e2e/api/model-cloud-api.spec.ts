import type { APIResponse } from "@playwright/test";

import {
  MODEL_COMPLETE_CHECK_LIMIT,
  type ModelDownloadResponse,
  type ModelLibraryResponse,
  type ReserveModelResponse,
} from "@/lib/model-cloud/contract";
import { MODEL_CLOUD_TEST_HEADER, type ModelCloudTestOverrides } from "@/lib/model-cloud/testing";

import { expectApiError, expectJson, type ArtikinApi } from "../fixtures/api-client";
import { requireFeatures } from "../fixtures/features";
import { expect, test } from "../fixtures/test";

/**
 * Model cloud library API on the local storage adapter — ADR-073, ARCHITECTURE §9.11 / §12,
 * TEST_PLAN §4.27 (MCL). The E2E server runs with `MODEL_STORAGE=local` and NEXT_PUBLIC_E2E=1, so
 * every request may carry the `x-artikin-test-model-cloud` override: site-wide limits are lifted
 * by default (the site's counters persist in .data/pglite-e2e and other tests run in parallel),
 * and a site cap is reached with `0`. Reservations and models deleted within the hour keep
 * counting toward the site's storage for an hour, so sizes stay small. Ids are random
 * SHA-256-shaped strings: the server only checks sizes; the client verifies hashes.
 */

const MIB = 1024 * 1024;
const SITE_UNLIMITED = { siteBytes: 1e15, siteUploadsPerMonth: 1e9, siteDownloadBytesPerMonth: 1e15 };

type UploadReservation = Extract<ReserveModelResponse, { status: "upload" }>;

function randomId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function cloud(overrides: ModelCloudTestOverrides = {}): Record<string, string> {
  return { [MODEL_CLOUD_TEST_HEADER]: JSON.stringify({ ...overrides, limits: { ...SITE_UNLIMITED, ...overrides.limits } }) };
}

function model(size: number, extra: Record<string, unknown> = {}) {
  return { id: randomId(), name: "Hero.vrm", format: "vrm", size, ...extra };
}

class ModelCloud {
  constructor(
    readonly api: ArtikinApi,
    readonly overrides: ModelCloudTestOverrides = {},
  ) {}

  private headers(extra: Record<string, string> = {}) {
    return { ...cloud(this.overrides), ...extra };
  }

  library(): Promise<APIResponse> {
    return this.api.raw("GET", "/api/models", { headers: this.headers() });
  }

  reserve(body: unknown): Promise<APIResponse> {
    return this.api.raw("POST", "/api/models", { data: body, headers: this.headers() });
  }

  async reserveUpload(body: { size: number }): Promise<UploadReservation> {
    return expectJson<UploadReservation>(await this.reserve(body), 201);
  }

  put(url: string, bytes: Buffer, headers: Record<string, string> = {}): Promise<APIResponse> {
    return this.api.raw("PUT", url, { data: bytes, headers });
  }

  complete(id: string): Promise<APIResponse> {
    return this.api.raw("POST", `/api/models/${id}/complete`, { data: {}, headers: this.headers() });
  }

  download(id: string, site = "same-origin"): Promise<APIResponse> {
    return this.api.raw("GET", `/api/models/${id}/download`, { headers: this.headers({ "sec-fetch-site": site }) });
  }

  fetch(url: string): Promise<APIResponse> {
    return this.api.raw("GET", url, { headers: this.headers({ "sec-fetch-site": "same-origin" }) });
  }

  remove(id: string): Promise<APIResponse> {
    return this.api.raw("DELETE", `/api/models/${id}`, { headers: this.headers() });
  }

  /** Reserves, uploads and completes a model of `size` bytes. */
  async store(size: number): Promise<{ id: string; bytes: Buffer }> {
    const body = model(size);
    const bytes = Buffer.alloc(size, 7);
    const { upload } = await this.reserveUpload(body);
    expect((await this.put(upload.url, bytes, upload.headers)).status()).toBe(200);
    await expectJson(await this.complete(body.id), 200);
    return { id: body.id, bytes };
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test.describe("Model cloud library API", () => {
  test.beforeEach(() => requireFeatures("modelCloudApi"));

  test("MCL-01 requires a session on every method @p0", async ({ api }) => {
    const id = randomId();
    const library = new ModelCloud(api);
    for (const response of [
      await library.library(),
      await library.reserve(model(10)),
      await library.complete(id),
      await library.download(id),
      await library.fetch(`/api/models/${id}/content?ticket=${"a".repeat(32)}`),
      await library.remove(id),
    ]) {
      await expectApiError(response, 401, "UNAUTHORIZED");
    }
  });

  test("MCL-02 upload, complete, list, download (direct and once through the fallback) and delete @p0", async ({ signedInApi }) => {
    const library = new ModelCloud(signedInApi.api);
    const empty = await library.library();
    expect(empty.headers()["cache-control"]).toBe("private, no-store");
    expect(await expectJson<ModelLibraryResponse>(empty, 200)).toMatchObject({
      enabled: true,
      models: [],
      limits: { models: 5, bytes: 400 * MIB, fileBytes: 200 * MIB },
    });

    const body = model(6, { name: "  Dancer.vrm  " });
    const bytes = Buffer.from([103, 108, 84, 70, 2, 0]);
    const { upload } = await library.reserveUpload(body);
    expect(upload).toMatchObject({ method: "PUT", headers: { "content-type": "model/gltf-binary" } });
    expect(upload.url).toMatch(/^\/api\/model-storage\?op=put&/);
    // Asking again during the upload renews the instruction without counting another upload.
    await library.reserveUpload(body);

    expect((await library.put(upload.url, bytes, upload.headers)).status()).toBe(200);
    expect((await library.put(upload.url, bytes, upload.headers)).status()).toBe(409);
    const { model: stored } = await expectJson<{ model: { id: string; name: string; size: number } }>(await library.complete(body.id), 200);
    expect(stored).toMatchObject({ id: body.id, name: "Dancer.vrm", format: "vrm", size: 6 });
    expect(await expectJson(await library.reserve(body), 200)).toEqual({ status: "ready", model: stored });
    expect(await expectJson<ModelLibraryResponse>(await library.library(), 200)).toMatchObject({
      models: [stored],
      usage: { models: 1, bytes: 6, uploadsThisMonth: 1, downloadBytesThisMonth: 0 },
    });

    const link = await expectJson<ModelDownloadResponse>(await library.download(body.id), 200);
    expect(link).toMatchObject({ size: 6, name: "Dancer.vrm", format: "vrm" });
    const direct = await library.fetch(link.url);
    expect(direct.status()).toBe(200);
    expect(await direct.body()).toEqual(bytes);
    const fallback = await library.fetch(link.fallbackUrl);
    expect(fallback.status()).toBe(200);
    expect(fallback.headers()["content-type"]).toBe("model/gltf-binary");
    expect(await fallback.body()).toEqual(bytes);
    await expectApiError(await library.fetch(link.fallbackUrl), 404, "NOT_FOUND");
    expect(await expectJson<ModelLibraryResponse>(await library.library(), 200)).toMatchObject({ usage: { downloadBytesThisMonth: 6 } });

    expect((await library.remove(body.id)).status()).toBe(204);
    expect((await library.remove(body.id)).status()).toBe(204);
    // Its upload link still works for a while, so the deleted model keeps counting (MCL-30).
    expect(await expectJson<ModelLibraryResponse>(await library.library(), 200)).toMatchObject({ models: [], usage: { models: 1, bytes: 6 } });
    await expectApiError(await library.fetch(link.url), 404, "NOT_FOUND");
  });

  test("MCL-03 validates the request: JSON only, a small body, a SHA-256 id and at most 200 MB @p0", async ({ signedInApi }) => {
    const library = new ModelCloud(signedInApi.api);
    await expectApiError(
      await signedInApi.api.raw("POST", "/api/models", { data: JSON.stringify(model(10)), headers: { ...cloud(), "content-type": "text/plain" } }),
      400,
      "VALIDATION_ERROR",
    );
    const huge = await expectApiError(await library.reserve({ ...model(10), padding: "x".repeat(5 * 1024) }), 413, "PAYLOAD_TOO_LARGE");
    expect(huge.error.details).toMatchObject({ field: "body" });
    for (const invalid of [
      model(10, { id: "not-a-hash" }),
      model(10, { name: "" }),
      model(10, { name: "two\nlines" }),
      model(10, { format: "fbx" }),
      model(0),
      model(1.5),
    ]) {
      await expectApiError(await library.reserve(invalid), 400, "VALIDATION_ERROR");
    }
    const tooLarge = await expectApiError(await library.reserve(model(200 * MIB + 1)), 413, "PAYLOAD_TOO_LARGE");
    expect(tooLarge.error.details).toMatchObject({ field: "size", maxBytes: 200 * MIB });
    await expectApiError(await library.complete("not-a-hash"), 404, "NOT_FOUND");
  });

  test("MCL-04 another account's model answers like a missing one @p0", async ({ signedInApi, otherApi }) => {
    const mine = await new ModelCloud(signedInApi.api).store(4);
    const theirs = new ModelCloud(otherApi.api);
    expect(await expectJson<ModelLibraryResponse>(await theirs.library(), 200)).toMatchObject({ models: [] });
    const bodies = [
      await expectApiError(await theirs.download(mine.id), 404, "NOT_FOUND"),
      await expectApiError(await theirs.complete(mine.id), 404, "NOT_FOUND"),
      await expectApiError(await theirs.download(randomId()), 404, "NOT_FOUND"),
    ];
    expect(new Set(bodies.map((body) => JSON.stringify(body))).size).toBe(1);
    expect((await theirs.remove(mine.id)).status()).toBe(204);
    expect(await expectJson<ModelLibraryResponse>(await new ModelCloud(signedInApi.api).library(), 200)).toMatchObject({
      models: [{ id: mine.id }],
    });
  });

  test("MCL-05 keeps an account within its model count and bytes, uploads in progress and recent deletes included @p0", async ({ signedInApi, otherApi }) => {
    const library = new ModelCloud(signedInApi.api);
    const first = model(MIB);
    await library.reserveUpload(first);
    for (let n = 1; n < 5; n += 1) await library.reserveUpload(model(MIB));
    const count = await expectApiError(await library.reserve(model(MIB)), 409, "MODEL_LIMIT_REACHED");
    expect(count.error.details).toEqual({ kind: "count", limit: 5, count: 5 });
    expect(count.error.message).toContain("Delete one in Saved models");
    // A deleted reservation's link can still store a file, so it keeps its place for now.
    expect((await library.remove(first.id)).status()).toBe(204);
    const deleted = await expectApiError(await library.reserve(model(MIB)), 409, "MODEL_LIMIT_REACHED");
    expect(deleted.error.message).toMatch(/A model you deleted recently still counts for about \d+ minutes\./);

    // Bytes against a 3 MB account (the default 400 MB is listed in MCL-02).
    const other = new ModelCloud(otherApi.api, { limits: { userBytes: 3 * MIB } });
    await other.reserveUpload(model(1.5 * MIB));
    await other.reserveUpload(model(1.5 * MIB));
    const bytes = await expectApiError(await other.reserve(model(MIB)), 409, "MODEL_LIMIT_REACHED");
    expect(bytes.error.details).toEqual({ kind: "bytes", limit: 3 * MIB, used: 3 * MIB, size: MIB });
    expect(bytes.error.message).toContain("3 MB");
  });

  test("MCL-06 monthly upload and download budgets answer 429 with the reset date @p1", async ({ signedInApi }) => {
    const twoUploads = new ModelCloud(signedInApi.api, { limits: { userUploadsPerMonth: 2 } });
    await twoUploads.reserveUpload(model(10));
    const { id } = await twoUploads.store(10);
    const uploads = await expectApiError(await twoUploads.reserve(model(10)), 429, "MODEL_UPLOAD_QUOTA_REACHED");
    expect(uploads.error.details).toMatchObject({ scope: "user", limit: 2, resetsAt: expect.stringMatching(/^\d{4}-\d{2}-01T00:00:00\.000Z$/) });

    const oneDownload = new ModelCloud(signedInApi.api, { limits: { userDownloadBytesPerMonth: 10 } });
    await expectJson(await oneDownload.download(id), 200);
    const downloads = await expectApiError(await oneDownload.download(id), 429, "MODEL_DOWNLOAD_QUOTA_REACHED");
    expect(downloads.error.details).toMatchObject({ scope: "user", limit: 10 });
    expect(downloads.error.message).toContain("You can still import the model file on this device.");
  });

  test("MCL-07 site-wide caps: storage, uploads and downloads @p1", async ({ signedInApi }) => {
    const { id } = await new ModelCloud(signedInApi.api).store(8);
    const full = new ModelCloud(signedInApi.api, { limits: { siteBytes: 0 } });
    await expectApiError(await full.reserve(model(MIB)), 409, "MODEL_STORAGE_FULL");
    const noUploads = await expectApiError(
      await new ModelCloud(signedInApi.api, { limits: { siteUploadsPerMonth: 0 } }).reserve(model(MIB)),
      429,
      "MODEL_UPLOAD_QUOTA_REACHED",
    );
    expect(noUploads.error.details).toMatchObject({ scope: "site", limit: 0 });
    const noDownloads = await expectApiError(
      await new ModelCloud(signedInApi.api, { limits: { siteDownloadBytesPerMonth: 0 } }).download(id),
      429,
      "MODEL_DOWNLOAD_QUOTA_REACHED",
    );
    expect(noDownloads.error.details).toMatchObject({ scope: "site" });
    // Refusals count nothing.
    expect(await expectJson<ModelLibraryResponse>(await new ModelCloud(signedInApi.api).library(), 200)).toMatchObject({
      usage: { models: 1, uploadsThisMonth: 1, downloadBytesThisMonth: 0 },
    });
  });

  test("MCL-08 the allowlist and a server without storage keep the library silent @p0", async ({ signedInApi }) => {
    const outsider = new ModelCloud(signedInApi.api, { allowedEmails: ["owner@example.com"] });
    expect(await expectJson(await outsider.library(), 200)).toEqual({ enabled: false });
    await expectApiError(await outsider.reserve(model(10)), 403, "MODEL_CLOUD_NOT_ALLOWED");
    const listed = new ModelCloud(signedInApi.api, { allowedEmails: [signedInApi.user.email.toUpperCase()] });
    expect(await expectJson<ModelLibraryResponse>(await listed.library(), 200)).toMatchObject({ enabled: true });

    const off = new ModelCloud(signedInApi.api, { storage: "off" });
    expect(await expectJson(await off.library(), 200)).toEqual({ enabled: false });
    const id = randomId();
    for (const response of [await off.reserve(model(10)), await off.complete(id), await off.download(id), await off.remove(id)]) {
      await expectApiError(response, 503, "MODEL_STORAGE_NOT_CONFIGURED");
    }
  });

  test("MCL-09 complete: not uploaded yet → 409; a different size → 422, the file goes and the reservation keeps its place @p0", async ({ signedInApi }) => {
    const library = new ModelCloud(signedInApi.api);
    const body = model(8);
    const { upload } = await library.reserveUpload(body);
    await expectApiError(await library.complete(body.id), 409, "MODEL_UPLOAD_INCOMPLETE");
    expect((await library.put(upload.url, Buffer.alloc(5), upload.headers)).status()).toBe(200);
    const mismatch = await expectApiError(await library.complete(body.id), 422, "MODEL_SIZE_MISMATCH");
    expect(mismatch.error.details).toEqual({ expected: 8, actual: 5 });
    // The bytes are gone; the reservation still counts, and asking again renews it without counting an upload.
    await expectApiError(await library.complete(body.id), 409, "MODEL_UPLOAD_INCOMPLETE");
    expect(await expectJson<ModelLibraryResponse>(await library.library(), 200)).toMatchObject({ usage: { models: 1, bytes: 8, uploadsThisMonth: 1 } });
    const again = await library.reserveUpload(body);
    expect((await library.put(again.upload.url, Buffer.alloc(9), again.upload.headers)).status()).toBe(413);
    expect((await library.put(again.upload.url, Buffer.alloc(8), again.upload.headers)).status()).toBe(200);
    await expectJson(await library.complete(body.id), 200);
    expect(await expectJson<ModelLibraryResponse>(await library.library(), 200)).toMatchObject({ usage: { models: 1, uploadsThisMonth: 1 } });
  });

  test("MCL-10 signed storage links: tampering and expiry → 403, the fallback ticket expires too @p0", async ({ signedInApi }) => {
    const library = new ModelCloud(signedInApi.api);
    const body = model(4);
    const { upload } = await library.reserveUpload(body);
    for (const url of [
      upload.url.replace("max=4", "max=400"),
      upload.url.replace(/sig=[\w-]+/, "sig=AAAA"),
      upload.url.replace(/models%2F[\w-]+%2F/, "models%2Fsomeone-else%2F"),
      upload.url.replace("op=put", "op=get"),
    ]) {
      await expectApiError(await library.put(url, Buffer.alloc(4), upload.headers), 403, "FORBIDDEN");
    }

    const shortLived = new ModelCloud(signedInApi.api, { uploadUrlTtlSeconds: 1, downloadUrlTtlSeconds: 1, downloadTicketTtlSeconds: 1 });
    const late = model(4);
    const lateUpload = await shortLived.reserveUpload(late);
    await pause(1_500);
    await expectApiError(await shortLived.put(lateUpload.upload.url, Buffer.alloc(4), lateUpload.upload.headers), 403, "FORBIDDEN");

    expect((await library.put(upload.url, Buffer.alloc(4), upload.headers)).status()).toBe(200);
    await expectJson(await library.complete(body.id), 200);
    const link = await expectJson<ModelDownloadResponse>(await shortLived.download(body.id), 200);
    await pause(1_500);
    await expectApiError(await library.fetch(link.url), 403, "FORBIDDEN");
    await expectApiError(await library.fetch(link.fallbackUrl), 404, "NOT_FOUND");
  });

  test("MCL-11 a download started by another site is refused @p1", async ({ signedInApi }) => {
    const library = new ModelCloud(signedInApi.api);
    const { id } = await library.store(3);
    await expectApiError(await library.download(id, "cross-site"), 403, "FORBIDDEN");
    await expectJson(await library.download(id, "same-origin"), 200);
  });

  test("MCL-12 expired reservations stop counting and are cleaned up @p1", async ({ signedInApi }) => {
    const quick = new ModelCloud(signedInApi.api, { uploadUrlTtlSeconds: 1, pendingGraceSeconds: 0 });
    const reserved = [];
    for (let n = 0; n < 5; n += 1) reserved.push(await quick.reserveUpload(model(MIB)));
    await expectApiError(await quick.reserve(model(MIB)), 409, "MODEL_LIMIT_REACHED");
    await pause(1_500);
    expect(await expectJson<ModelLibraryResponse>(await quick.library(), 200)).toMatchObject({ usage: { models: 0, bytes: 0 } });
    await quick.reserveUpload(model(MIB));
    expect(await expectJson<ModelLibraryResponse>(await quick.library(), 200)).toMatchObject({ usage: { models: 1, uploadsThisMonth: 6 } });
  });

  test("MCL-30 a deleted model keeps counting while its upload link works; another size for a held model → 409 @p0", async ({ signedInApi }) => {
    const library = new ModelCloud(signedInApi.api);
    const stored = await library.store(4);
    expect((await library.remove(stored.id)).status()).toBe(204);
    expect(await expectJson<ModelLibraryResponse>(await library.library(), 200)).toMatchObject({ models: [], usage: { models: 1, bytes: 4 } });
    await expectApiError(await library.download(stored.id), 404, "NOT_FOUND");
    await expectApiError(await library.complete(stored.id), 404, "NOT_FOUND");
    const conflict = await expectApiError(await library.reserve(model(5, { id: stored.id })), 409, "MODEL_SIZE_CONFLICT");
    expect(conflict.error.details).toMatchObject({ expected: 4, actual: 5 });
    expect(conflict.error.message).toContain("Try again in about");

    // Saving it again is a new upload, in the place it still holds.
    const again = await library.reserveUpload(model(4, { id: stored.id }));
    expect((await library.put(again.upload.url, stored.bytes, again.upload.headers)).status()).toBe(200);
    await expectJson(await library.complete(stored.id), 200);
    expect(await expectJson<ModelLibraryResponse>(await library.library(), 200)).toMatchObject({
      models: [{ id: stored.id }],
      usage: { models: 1, bytes: 4, uploadsThisMonth: 2 },
    });

    // Once its link can no longer store a file, a deleted model stops counting (short lifetimes here).
    const quick = new ModelCloud(signedInApi.api, { uploadUrlTtlSeconds: 2, pendingGraceSeconds: 0 });
    const brief = model(3);
    await quick.reserveUpload(brief);
    expect((await quick.remove(brief.id)).status()).toBe(204);
    expect(await expectJson<ModelLibraryResponse>(await quick.library(), 200)).toMatchObject({ usage: { models: 2, bytes: 7 } });
    await pause(2_500);
    expect(await expectJson<ModelLibraryResponse>(await quick.library(), 200)).toMatchObject({ usage: { models: 1, bytes: 4 } });
  });

  test("MCL-31 one reservation checks its file a limited number of times @p1", async ({ signedInApi }) => {
    const library = new ModelCloud(signedInApi.api);
    const body = model(4);
    const { upload } = await library.reserveUpload(body);
    for (let n = 0; n < MODEL_COMPLETE_CHECK_LIMIT; n += 1) {
      await expectApiError(await library.complete(body.id), 409, "MODEL_UPLOAD_INCOMPLETE");
    }
    expect((await library.put(upload.url, Buffer.alloc(4), upload.headers)).status()).toBe(200);
    const limited = await expectApiError(await library.complete(body.id), 429, "MODEL_COMPLETE_LIMIT_REACHED");
    expect(limited.error.details).toMatchObject({ limit: MODEL_COMPLETE_CHECK_LIMIT, resetsAt: expect.any(String) });
    expect(limited.error.message).toContain("The model still works on this device.");
    // Renewing the reservation doesn't start over.
    await expectApiError(await library.reserve(body), 429, "MODEL_COMPLETE_LIMIT_REACHED");
  });

  test("MCL-32 parallel uploads to one link keep one file and refuse the others with 409 @p1", async ({ signedInApi }) => {
    const library = new ModelCloud(signedInApi.api);
    const body = model(256 * 1024);
    const { upload } = await library.reserveUpload(body);
    const responses = await Promise.all(
      [1, 2, 3].map((byte) => library.put(upload.url, Buffer.alloc(body.size, byte), upload.headers)),
    );
    expect(responses.map((response) => response.status()).sort()).toEqual([200, 409, 409]);
    await expectJson(await library.complete(body.id), 200);
  });
});
