import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { modelUsage, user, userModel } from "@/lib/db/schema";
import { createTestDb, type TestDatabase } from "@/lib/db/test-utils";
import { MODEL_CLOUD_DEFAULT_LIMITS, MODEL_CLOUD_MAX_FILE_BYTES } from "@/lib/model-cloud/contract";

import { AppError, ModelStorageUnavailableError } from "../errors";
import type { ModelCloudConfig } from "./config";
import { createModelCloudService, type ModelCloudUser } from "./service";
import type { ModelStorage } from "./storage";

const MIB = 1024 * 1024;
const ANA: ModelCloudUser = { id: "ana", email: "ana@example.com" };
const BEN: ModelCloudUser = { id: "ben", email: "ben@example.com" };
const START = new Date("2026-12-02T10:00:00.000Z");
const MINUTE = 60 * 1000;

const BASE_CONFIG: ModelCloudConfig = {
  storage: "local",
  localDir: "unused",
  allowedEmails: null,
  limits: { ...MODEL_CLOUD_DEFAULT_LIMITS },
  uploadUrlTtlMs: 30 * MINUTE,
  downloadUrlTtlMs: 15 * MINUTE,
  pendingGraceMs: 30 * MINUTE,
};

const modelId = (n: number) => n.toString(16).padStart(64, "0");
const keyOf = (userId: string, n: number) => `models/${userId}/${modelId(n)}.glb`;
const request = (n: number, size = 10 * MIB, extra: Record<string, unknown> = {}) => ({
  id: modelId(n),
  name: `Model ${n}.vrm`,
  format: "vrm",
  size,
  ...extra,
});

/** In-memory storage: `files` maps keys to sizes. */
function fakeStorage() {
  const files = new Map<string, number>();
  const removed: string[] = [];
  const storage: ModelStorage = {
    kind: "local",
    createUpload: async (key, size, expiresAt) => ({
      method: "PUT",
      url: `/fake-upload?key=${encodeURIComponent(key)}&max=${size}`,
      headers: { "content-type": "model/gltf-binary" },
      expiresAt: expiresAt.toISOString(),
    }),
    createDownloadUrl: async (key, expiresAt) => `https://storage.example.com/${key}?until=${expiresAt.getTime()}`,
    stat: async (key) => (files.has(key) ? { size: files.get(key) ?? 0 } : null),
    read: async (key) => {
      const size = files.get(key);
      return size === undefined ? null : { body: new Blob([new Uint8Array(4)]).stream(), size };
    },
    remove: async (keys) => {
      for (const key of keys) {
        files.delete(key);
        removed.push(key);
      }
    },
  };
  return { storage, files, removed };
}

async function rejection(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("Expected the promise to reject");
}

describe("model cloud service", () => {
  let testDb: TestDatabase;
  let clock: Date;
  let store: ReturnType<typeof fakeStorage>;

  const service = (config: Partial<ModelCloudConfig> = {}, storage: ModelStorage | null = store.storage) =>
    createModelCloudService({ db: testDb.db, config: { ...BASE_CONFIG, ...config }, storage, now: () => clock });
  const withLimits = (limits: Partial<ModelCloudConfig["limits"]>) => service({ limits: { ...BASE_CONFIG.limits, ...limits } });

  /** Reserves, "uploads" and completes a model. */
  async function addReadyModel(account: ModelCloudUser, n: number, size = 10 * MIB) {
    await service().reserve(account, request(n, size));
    store.files.set(keyOf(account.id, n), size);
    return (await service().complete(account, modelId(n))).model;
  }

  const rows = () => testDb.db.select().from(userModel);

  beforeAll(async () => {
    testDb = await createTestDb();
    for (const account of [ANA, BEN]) {
      await testDb.db.insert(user).values({ id: account.id, name: account.id, email: account.email });
    }
  });

  afterAll(async () => {
    await testDb.close();
  });

  beforeEach(async () => {
    await testDb.db.delete(userModel);
    await testDb.db.delete(modelUsage);
    clock = START;
    store = fakeStorage();
  });

  it("is off without storage and for accounts outside the allowlist", async () => {
    expect(await service({ storage: null }, null).library(ANA)).toEqual({ enabled: false });
    expect((await rejection(service({ storage: null }, null).reserve(ANA, request(1)))).code).toBe("MODEL_STORAGE_NOT_CONFIGURED");

    const listed = service({ allowedEmails: new Set(["ana@example.com"]) });
    expect(await listed.library(BEN)).toEqual({ enabled: false });
    expect((await rejection(listed.reserve(BEN, request(1)))).code).toBe("MODEL_CLOUD_NOT_ALLOWED");
    expect(await listed.library({ ...ANA, email: " ANA@Example.com" })).toMatchObject({ enabled: true });
  });

  it("reserves an upload, completes it and lists the model; asking again is idempotent", async () => {
    const reserved = await service().reserve(ANA, request(1, 12 * MIB, { id: modelId(1).toUpperCase() }));
    expect(reserved).toEqual({
      status: "upload",
      upload: {
        method: "PUT",
        url: `/fake-upload?key=${encodeURIComponent(keyOf("ana", 1))}&max=${12 * MIB}`,
        headers: { "content-type": "model/gltf-binary" },
        expiresAt: new Date(START.getTime() + 30 * MINUTE).toISOString(),
      },
    });
    expect(await rows()).toMatchObject([{ userId: "ana", id: modelId(1), status: "pending", storageKey: keyOf("ana", 1) }]);
    expect(await service().library(ANA)).toMatchObject({
      enabled: true,
      models: [],
      usage: { models: 1, bytes: 12 * MIB, uploadsThisMonth: 1, downloadBytesThisMonth: 0, resetsAt: "2027-01-01T00:00:00.000Z" },
      limits: { models: 5, bytes: 400 * MIB, fileBytes: MODEL_CLOUD_MAX_FILE_BYTES, uploadsPerMonth: 20, downloadBytesPerMonth: 3 * 1024 * MIB },
    });

    store.files.set(keyOf("ana", 1), 12 * MIB);
    clock = new Date(START.getTime() + MINUTE);
    const model = { id: modelId(1), name: "Model 1.vrm", format: "vrm", size: 12 * MIB, createdAt: START.toISOString() };
    expect(await service().complete(ANA, modelId(1))).toEqual({ model });
    expect(await service().complete(ANA, modelId(1))).toEqual({ model });
    expect(await service().reserve(ANA, request(1, 12 * MIB))).toEqual({ status: "ready", model });
    expect(await service().library(ANA)).toMatchObject({ models: [model], usage: { models: 1, uploadsThisMonth: 1 } });
  });

  it("renews an upload in progress without counting another upload", async () => {
    await service().reserve(ANA, request(1));
    clock = new Date(START.getTime() + 20 * MINUTE);
    const renewed = await service().reserve(ANA, request(1, 10 * MIB, { name: "Renamed.vrm" }));
    expect(renewed).toMatchObject({ status: "upload", upload: { expiresAt: new Date(clock.getTime() + 30 * MINUTE).toISOString() } });
    expect(await rows()).toMatchObject([{ name: "Renamed.vrm", status: "pending" }]);
    expect(await service().library(ANA)).toMatchObject({ usage: { models: 1, uploadsThisMonth: 1 } });
  });

  it("validates the request and refuses files over the 200 MB limit with 413", async () => {
    const invalid = await rejection(service().reserve(ANA, { id: "not-a-hash", name: "", format: "fbx", size: 0 }));
    expect(invalid.code).toBe("VALIDATION_ERROR");
    expect((invalid.details?.issues as { path: string }[]).map((issue) => issue.path).sort()).toEqual(["format", "id", "name", "size"]);

    const tooLarge = await rejection(service().reserve(ANA, request(1, MODEL_CLOUD_MAX_FILE_BYTES + 1)));
    expect(tooLarge).toMatchObject({ code: "PAYLOAD_TOO_LARGE", status: 413, details: { field: "size", maxBytes: MODEL_CLOUD_MAX_FILE_BYTES } });
    expect(tooLarge.message).toBe("The file is 200.1 MB; the limit is 200 MB.");

    // The longest name a scene accepts fits the column.
    await service().reserve(ANA, request(2, MODEL_CLOUD_MAX_FILE_BYTES, { name: "n".repeat(80) }));
    expect(await rows()).toHaveLength(1);
  });

  it("keeps an account within its model count and bytes, uploads in progress included", async () => {
    for (let n = 1; n <= 5; n += 1) await service().reserve(ANA, request(n, MIB));
    const count = await rejection(service().reserve(ANA, request(6, MIB)));
    expect(count).toMatchObject({ code: "MODEL_LIMIT_REACHED", status: 409, details: { kind: "count", limit: 5, count: 5 } });
    expect(count.message).toBe(
      "Your account already keeps 5 models, the limit. Delete one in Saved models to keep this one too. The model still works on this device.",
    );

    await service().reserve(BEN, request(1, 200 * MIB));
    await service().reserve(BEN, request(2, 100 * MIB));
    const bytes = await rejection(service().reserve(BEN, request(3, 120 * MIB)));
    expect(bytes).toMatchObject({ code: "MODEL_LIMIT_REACHED", details: { kind: "bytes", limit: 400 * MIB, used: 300 * MIB, size: 120 * MIB } });
    expect(bytes.message).toBe(
      "Your account can keep 400 MB of models: 300 MB are used and this one needs 120 MB. Delete a model in Saved models to make room. The model still works on this device.",
    );
    // A refusal counts nothing.
    expect(await service().library(BEN)).toMatchObject({ usage: { models: 2, uploadsThisMonth: 2 } });
  });

  it("stops at the site's storage cap across accounts without counting the refused upload", async () => {
    await withLimits({ siteBytes: 250 * MIB }).reserve(ANA, request(1, 200 * MIB));
    const full = await rejection(withLimits({ siteBytes: 250 * MIB }).reserve(BEN, request(1, 100 * MIB)));
    expect(full).toMatchObject({ code: "MODEL_STORAGE_FULL", status: 409 });
    expect(full.message).toBe(
      "Artikin's model storage is full right now, so this model wasn't saved to your account. It stays on this device and works as usual.",
    );
    expect(await service().library(BEN)).toMatchObject({ usage: { models: 0, uploadsThisMonth: 0 } });
    expect((await rejection(withLimits({ siteBytes: 0 }).reserve(BEN, request(2, MIB)))).code).toBe("MODEL_STORAGE_FULL");
  });

  it("counts uploads per account and for the site in each UTC month", async () => {
    const twoPerMonth = () => withLimits({ userUploadsPerMonth: 2 });
    await twoPerMonth().reserve(ANA, request(1, MIB));
    await twoPerMonth().reserve(ANA, request(2, MIB));
    const user = await rejection(twoPerMonth().reserve(ANA, request(3, MIB)));
    expect(user).toMatchObject({
      code: "MODEL_UPLOAD_QUOTA_REACHED",
      status: 429,
      details: { scope: "user", limit: 2, resetsAt: "2027-01-01T00:00:00.000Z" },
    });
    expect(user.message).toBe(
      "You've saved 2 models to your account this month, the most per month. You can save more from January 1, 2027. The model still works on this device.",
    );
    clock = new Date("2027-01-01T00:00:00.000Z");
    expect(await twoPerMonth().reserve(ANA, request(3, MIB))).toMatchObject({ status: "upload" });

    const site = await rejection(withLimits({ siteUploadsPerMonth: 1 }).reserve(BEN, request(1, MIB)));
    expect(site).toMatchObject({ details: { scope: "site", limit: 1, resetsAt: "2027-02-01T00:00:00.000Z" } });
    expect(site.message).toBe(
      "Artikin has reached this month's limit for saving models. You can save models again from February 1, 2027. The model still works on this device.",
    );
    expect((await rejection(withLimits({ userUploadsPerMonth: 0 }).reserve(BEN, request(1, MIB)))).message).toBe(
      "Saving models to your account is switched off on this site. The model still works on this device.",
    );
  });

  it("ignores expired reservations and removes them lazily, row and file", async () => {
    for (let n = 1; n <= 5; n += 1) await service().reserve(ANA, request(n, MIB));
    await service().reserve(BEN, request(9, MIB));
    store.files.set(keyOf("ana", 1), MIB);
    store.files.set(keyOf("ben", 9), MIB);

    // Still holding their places within the grace period after the instruction expired.
    clock = new Date(START.getTime() + 59 * MINUTE);
    expect((await rejection(service().reserve(ANA, request(6, MIB)))).code).toBe("MODEL_LIMIT_REACHED");

    clock = new Date(START.getTime() + 61 * MINUTE);
    expect(await service().library(ANA)).toMatchObject({ usage: { models: 0, bytes: 0 } });
    expect(await service().reserve(ANA, request(6, MIB))).toMatchObject({ status: "upload" });
    const left = await rows();
    expect(left.map((row) => `${row.userId}:${row.id === modelId(6) ? 6 : "?"}`)).toEqual(["ana:6"]);
    expect(store.removed).toEqual(expect.arrayContaining([keyOf("ana", 1), keyOf("ben", 9)]));
    expect(store.files.size).toBe(0);
  });

  it("completes only a stored file of the declared size", async () => {
    await service().reserve(ANA, request(1, 5 * MIB));
    expect(await rejection(service().complete(ANA, modelId(1)))).toMatchObject({ code: "MODEL_UPLOAD_INCOMPLETE", status: 409 });

    store.files.set(keyOf("ana", 1), 4 * MIB);
    const mismatch = await rejection(service().complete(ANA, modelId(1)));
    expect(mismatch).toMatchObject({ code: "MODEL_SIZE_MISMATCH", status: 422, details: { expected: 5 * MIB, actual: 4 * MIB } });
    expect(store.files.has(keyOf("ana", 1))).toBe(false);
    expect(await rows()).toEqual([]);

    await service().reserve(ANA, request(2, MIB));
    clock = new Date(START.getTime() + 61 * MINUTE);
    store.files.set(keyOf("ana", 2), MIB);
    expect(await rejection(service().complete(ANA, modelId(2)))).toMatchObject({ code: "NOT_FOUND", message: "This upload has expired. Save the model to your account again." });
    expect(await rows()).toEqual([]);
    expect(store.files.size).toBe(0);
  });

  it("counts downloads against monthly budgets and hands out a single-use fallback ticket", async () => {
    await addReadyModel(ANA, 1, 100 * MIB);
    const budget = () => withLimits({ userDownloadBytesPerMonth: 250 * MIB });
    const first = await budget().download(ANA, modelId(1));
    expect(first).toMatchObject({
      url: `https://storage.example.com/${keyOf("ana", 1)}?until=${START.getTime() + 15 * MINUTE}`,
      size: 100 * MIB,
      name: "Model 1.vrm",
      format: "vrm",
      expiresAt: new Date(START.getTime() + 15 * MINUTE).toISOString(),
    });
    expect(first.fallbackUrl).toMatch(new RegExp(`^/api/models/${modelId(1)}/content\\?ticket=[A-Za-z0-9_-]{32}$`));
    const second = await budget().download(ANA, modelId(1));
    const quota = await rejection(budget().download(ANA, modelId(1)));
    expect(quota).toMatchObject({ code: "MODEL_DOWNLOAD_QUOTA_REACHED", status: 429, details: { scope: "user", limit: 250 * MIB } });
    expect(quota.message).toBe(
      "You've downloaded 250 MB of models from your account this month, the limit. Downloads work again from January 1, 2027. You can still import the model file on this device.",
    );
    expect(await service().library(ANA)).toMatchObject({ usage: { downloadBytesThisMonth: 200 * MIB } });

    const ticketOf = (download: { fallbackUrl: string }) => new URL(download.fallbackUrl, "http://localhost").searchParams.get("ticket") ?? "";
    // Only the latest download's ticket works, and only once.
    expect((await rejection(service().openFallback(ANA, modelId(1), ticketOf(first)))).code).toBe("NOT_FOUND");
    expect(await service().openFallback(ANA, modelId(1), ticketOf(second))).toMatchObject({ size: 100 * MIB });
    expect((await rejection(service().openFallback(ANA, modelId(1), ticketOf(second)))).message).toBe(
      "This download link has expired or was already used. Download the model again.",
    );

    const third = await service().download(ANA, modelId(1));
    clock = new Date(START.getTime() + 16 * MINUTE);
    expect((await rejection(service().openFallback(ANA, modelId(1), ticketOf(third)))).code).toBe("NOT_FOUND");

    const site = await rejection(withLimits({ siteDownloadBytesPerMonth: 350 * MIB }).download(ANA, modelId(1)));
    expect(site).toMatchObject({ code: "MODEL_DOWNLOAD_QUOTA_REACHED", details: { scope: "site" } });
  });

  it("keeps accounts apart", async () => {
    await addReadyModel(ANA, 1);
    const { fallbackUrl } = await service().download(ANA, modelId(1));
    const ticket = new URL(fallbackUrl, "http://localhost").searchParams.get("ticket") ?? "";

    expect(await service().library(BEN)).toMatchObject({ models: [], usage: { models: 0 } });
    for (const attempt of [
      service().complete(BEN, modelId(1)),
      service().download(BEN, modelId(1)),
      service().openFallback(BEN, modelId(1), ticket),
    ]) {
      expect((await rejection(attempt)).code).toBe("NOT_FOUND");
    }
    await service().remove(BEN, modelId(1));
    expect(await service().library(ANA)).toMatchObject({ models: [{ id: modelId(1) }] });
    expect(store.files.has(keyOf("ana", 1))).toBe(true);
    // Ben's own upload of the same file is his alone.
    expect(await service().reserve(BEN, request(1))).toMatchObject({ status: "upload" });
  });

  it("deletes the file and the row; deleting again is fine", async () => {
    await addReadyModel(ANA, 1);
    await service().remove(ANA, modelId(1));
    expect(await rows()).toEqual([]);
    expect(store.files.size).toBe(0);
    await service().remove(ANA, modelId(1));
    expect((await rejection(service().remove(ANA, "not-a-model"))).code).toBe("NOT_FOUND");

    await addReadyModel(ANA, 2);
    const failing = { ...store.storage, remove: vi.fn(async () => Promise.reject(new ModelStorageUnavailableError())) };
    expect((await rejection(service({}, failing).remove(ANA, modelId(2)))).code).toBe("MODEL_STORAGE_UNAVAILABLE");
    expect(await rows()).toHaveLength(1);
  });

  it("never passes the model count under concurrent reservations", async () => {
    for (let n = 1; n <= 4; n += 1) await service().reserve(ANA, request(n, MIB));
    const results = await Promise.allSettled([service().reserve(ANA, request(5, MIB)), service().reserve(ANA, request(6, MIB))]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected").map((result) => (result.reason as AppError).code)).toEqual([
      "MODEL_LIMIT_REACHED",
    ]);
    expect(await rows()).toHaveLength(5);
  });
});
