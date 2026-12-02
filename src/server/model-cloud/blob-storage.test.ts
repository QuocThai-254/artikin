import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { MODEL_CLOUD_MAX_FILE_BYTES } from "@/lib/model-cloud/contract";

import { ModelStorageUnavailableError } from "../errors";
import { VERCEL_BLOB_API_VERSION, createVercelBlobStorage, vercelBlobPutHeaders, type VercelBlobSdk } from "./blob-storage";

const KEY = `models/ana/${"ab".repeat(32)}.glb`;
const NOW = Date.parse("2026-12-02T10:00:00.000Z");
const MINUTE = 60 * 1000;

class FakeBlobNotFoundError extends Error {}

/** A stand-in for @vercel/blob: the real SDK is never loaded by tests. */
function fakeSdk() {
  return {
    issueSignedToken: vi.fn(async (options: { validUntil?: number }) => ({
      delegationToken: "payload.signature",
      clientSigningToken: "client-signing-token",
      validUntil: options.validUntil ?? NOW + 60 * MINUTE,
    })),
    presignUrl: vi.fn(async (_token: unknown, options: { operation: string; pathname: string }) => ({
      presignedUrl: `https://blob.example.com/${options.operation}/${options.pathname}?vercel-blob-signature=s`,
    })),
    parseStoreIdFromDelegationToken: vi.fn(() => "abc123"),
    head: vi.fn(async () => ({ size: 1234 })),
    get: vi.fn(async () => null),
    del: vi.fn(async () => undefined),
    BlobNotFoundError: FakeBlobNotFoundError,
  };
}

function storageWith(sdk: ReturnType<typeof fakeSdk>, now = () => NOW) {
  return createVercelBlobStorage({ loadSdk: async () => sdk as unknown as VercelBlobSdk, now });
}

describe("Vercel Blob model storage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("mints a private, size-capped upload URL with the SDK's own browser PUT headers", async () => {
    const sdk = fakeSdk();
    const expiresAt = new Date(NOW + 30 * MINUTE);
    const upload = await storageWith(sdk).createUpload(KEY, 1234, expiresAt);

    expect(sdk.issueSignedToken).toHaveBeenCalledWith(
      expect.objectContaining({
        pathname: "*",
        operations: ["put"],
        validUntil: NOW + 60 * MINUTE,
        maximumSizeInBytes: MODEL_CLOUD_MAX_FILE_BYTES,
        allowedContentTypes: ["model/gltf-binary"],
      }),
    );
    expect(sdk.presignUrl).toHaveBeenCalledWith(
      { delegationToken: "payload.signature", clientSigningToken: "client-signing-token" },
      {
        operation: "put",
        pathname: KEY,
        access: "private",
        validUntil: expiresAt.getTime(),
        maximumSizeInBytes: 1234,
        allowedContentTypes: ["model/gltf-binary"],
        allowOverwrite: false,
        addRandomSuffix: false,
      },
    );
    expect(upload).toEqual({
      method: "PUT",
      url: `https://blob.example.com/put/${KEY}?vercel-blob-signature=s`,
      headers: {
        "x-api-blob-request-id": expect.stringMatching(new RegExp(`^abc123:${NOW}:[0-9a-f]{12}$`)),
        "x-vercel-blob-store-id": "abc123",
        "x-api-blob-request-attempt": "0",
        "x-api-version": "13",
        "x-content-length": "1234",
        "x-vercel-blob-access": "private",
        "x-content-type": "model/gltf-binary",
      },
      expiresAt: expiresAt.toISOString(),
    });
    expect(Object.keys(upload.headers)).not.toContain("authorization");
  });

  it("reuses a delegation until it would expire before the URL it signs", async () => {
    const sdk = fakeSdk();
    let now = NOW;
    const storage = storageWith(sdk, () => now);
    await storage.createUpload(KEY, 10, new Date(now + 30 * MINUTE));
    now += 20 * MINUTE;
    await storage.createUpload(KEY, 10, new Date(now + 30 * MINUTE));
    expect(sdk.issueSignedToken).toHaveBeenCalledTimes(1);

    now += 10 * MINUTE;
    await storage.createUpload(KEY, 10, new Date(now + 30 * MINUTE));
    expect(sdk.issueSignedToken).toHaveBeenCalledTimes(2);

    const url = await storage.createDownloadUrl(KEY, new Date(now + 15 * MINUTE));
    expect(url).toBe(`https://blob.example.com/get/${KEY}?vercel-blob-signature=s`);
    expect(sdk.issueSignedToken).toHaveBeenLastCalledWith(expect.objectContaining({ pathname: "*", operations: ["get"] }));
    expect(sdk.presignUrl).toHaveBeenLastCalledWith(expect.anything(), {
      operation: "get",
      pathname: KEY,
      access: "private",
      validUntil: now + 15 * MINUTE,
    });
  });

  it("answers missing files with null and turns provider failures into a 503 logged without data", async () => {
    const sdk = fakeSdk();
    const storage = storageWith(sdk);
    expect(await storage.stat(KEY)).toEqual({ size: 1234 });
    sdk.head.mockRejectedValueOnce(new FakeBlobNotFoundError("missing"));
    expect(await storage.stat(KEY)).toBeNull();
    expect(await storage.read(KEY)).toBeNull();
    await storage.remove([KEY]);
    expect(sdk.del).toHaveBeenCalledWith([KEY], expect.objectContaining({ abortSignal: expect.any(AbortSignal) }));

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    sdk.head.mockRejectedValueOnce(new Error(`Vercel Blob: token secret-value for ${KEY}`));
    await expect(storage.stat(KEY)).rejects.toBeInstanceOf(ModelStorageUnavailableError);
    sdk.issueSignedToken.mockRejectedValueOnce(new Error("secret-value"));
    await expect(storageWith(sdk).createUpload(KEY, 1, new Date(NOW + MINUTE))).rejects.toBeInstanceOf(ModelStorageUnavailableError);
    const logged = log.mock.calls.map((call) => String(call[0]));
    expect(logged).toEqual(["[models] Storage head failed: Error", "[models] Storage presign upload failed: Error"]);
  });

  it("matches the browser upload of the installed SDK (source read, not executed)", () => {
    // Re-check `vercelBlobPutHeaders` whenever this fails after an SDK update.
    const dist = path.join(process.cwd(), "node_modules", "@vercel", "blob", "dist");
    const source = readdirSync(dist)
      .filter((file) => file.endsWith(".js"))
      .map((file) => readFileSync(path.join(dist, file), "utf8"))
      .join("\n");
    expect(source).toContain(`var BLOB_API_VERSION = ${VERCEL_BLOB_API_VERSION};`);
    for (const header of [
      '"x-api-blob-request-id": requestId',
      '"x-vercel-blob-store-id": auth.storeId',
      '"x-api-blob-request-attempt": String(retryCount)',
      '"x-api-version": apiVersion',
      '{ "x-content-length": String(bodyLength) }',
      'access: "x-vercel-blob-access"',
      'contentType: "x-content-type"',
    ]) {
      expect(source).toContain(header);
    }
    // `uploadPresigned` adds only the content type to the access header for a single PUT.
    expect(source).toMatch(/var uploadPresigned = createPutMethod\(\{\s*allowedOptions: \["contentType"\]/);
    expect(Object.keys(vercelBlobPutHeaders("s", 1, "r")).sort()).toEqual(
      [
        "x-api-blob-request-attempt",
        "x-api-blob-request-id",
        "x-api-version",
        "x-content-length",
        "x-content-type",
        "x-vercel-blob-access",
        "x-vercel-blob-store-id",
      ].sort(),
    );
  });
});
