import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { MODEL_CLOUD_DEFAULT_LIMITS } from "@/lib/model-cloud/contract";
import { MODEL_CLOUD_TEST_HEADER } from "@/lib/model-cloud/testing";

import { ValidationError } from "../errors";
import { applyTestOverrides, getModelCloudConfig, readModelCloudConfig, resetModelCloudConfigForTests } from "./config";

const MIB = 1024 * 1024;
const ON_VERCEL = { VERCEL: "1", NODE_ENV: "production" };

describe("model cloud configuration", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    resetModelCloudConfigForTests();
  });

  it("uses Vercel Blob only in a production build on Vercel with a connected store", () => {
    const storageOf = (env: Record<string, string>) => readModelCloudConfig(env).storage;
    expect(storageOf({})).toBeNull();
    expect(storageOf({ ...ON_VERCEL, BLOB_STORE_ID: "store_abc" })).toBe("vercel-blob");
    expect(storageOf({ ...ON_VERCEL, BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_abc_def" })).toBe("vercel-blob");
    expect(storageOf({ ...ON_VERCEL })).toBeNull();
    // A pulled environment on a laptop (`next dev`), or store variables without Vercel, never load the SDK.
    expect(storageOf({ VERCEL: "1", NODE_ENV: "development", BLOB_STORE_ID: "store_abc" })).toBeNull();
    expect(storageOf({ NODE_ENV: "production", BLOB_STORE_ID: "store_abc", BLOB_READ_WRITE_TOKEN: "x" })).toBeNull();

    expect(storageOf({ MODEL_STORAGE: "local" })).toBe("local");
    expect(storageOf({ MODEL_STORAGE: " LOCAL " })).toBe("local");
    expect(storageOf({ ...ON_VERCEL, MODEL_STORAGE: "local" })).toBeNull();
    expect(storageOf({ ...ON_VERCEL, BLOB_STORE_ID: "store_abc", MODEL_STORAGE: "off" })).toBeNull();
  });

  it("reads limits in whole megabytes, the allowlist and the local directory", () => {
    const defaults = readModelCloudConfig({}, "/srv/app");
    expect(defaults.limits).toEqual(MODEL_CLOUD_DEFAULT_LIMITS);
    expect(defaults.allowedEmails).toBeNull();
    expect(defaults.localDir).toBe(path.resolve("/srv/app", ".data", "model-blobs"));
    expect(defaults).toMatchObject({
      uploadUrlTtlMs: 30 * 60_000,
      downloadUrlTtlMs: 2 * 60_000,
      downloadTicketTtlMs: 15 * 60_000,
      pendingGraceMs: 30 * 60_000,
    });

    const custom = readModelCloudConfig(
      {
        MODEL_CLOUD_USER_MODEL_LIMIT: "2",
        MODEL_CLOUD_USER_STORAGE_MB: "100",
        MODEL_CLOUD_SITE_STORAGE_MB: "0",
        MODEL_CLOUD_USER_MONTHLY_UPLOAD_LIMIT: "",
        MODEL_CLOUD_SITE_MONTHLY_DOWNLOAD_MB: "1024",
        MODEL_CLOUD_ALLOWED_EMAILS: " Owner@Example.com , friend@example.com,, ",
        MODEL_STORAGE_DIR: "blobs",
      },
      "/srv/app",
    );
    expect(custom.limits).toMatchObject({
      userModels: 2,
      userBytes: 100 * MIB,
      siteBytes: 0,
      userUploadsPerMonth: MODEL_CLOUD_DEFAULT_LIMITS.userUploadsPerMonth,
      siteDownloadBytesPerMonth: 1024 * MIB,
    });
    expect([...(custom.allowedEmails ?? [])]).toEqual(["owner@example.com", "friend@example.com"]);
    expect(custom.localDir).toBe(path.resolve("/srv/app", "blobs"));
  });

  it("switches the library off when a variable is invalid, naming it without its value", () => {
    expect(() => readModelCloudConfig({ MODEL_CLOUD_USER_STORAGE_MB: "lots" })).toThrow(
      "Invalid model cloud environment: MODEL_CLOUD_USER_STORAGE_MB",
    );
    vi.stubEnv("MODEL_STORAGE", "local");
    vi.stubEnv("MODEL_CLOUD_USER_MODEL_LIMIT", "-1");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(getModelCloudConfig().storage).toBeNull();
    expect(log).toHaveBeenCalledWith(
      "[models] Invalid model cloud environment: MODEL_CLOUD_USER_MODEL_LIMIT; the model library is off.",
    );
  });

  it("applies the E2E override header only in E2E builds", () => {
    const base = readModelCloudConfig({ MODEL_STORAGE: "local" });
    const headers = new Headers({
      [MODEL_CLOUD_TEST_HEADER]: JSON.stringify({
        allowedEmails: ["a@example.com"],
        limits: { siteBytes: 0 },
        uploadUrlTtlSeconds: 2,
        downloadTicketTtlSeconds: 3,
        pendingGraceSeconds: 0,
      }),
    });
    expect(applyTestOverrides(base, headers, false)).toBe(base);
    const overridden = applyTestOverrides(base, headers, true);
    expect(overridden).toMatchObject({
      storage: "local",
      uploadUrlTtlMs: 2000,
      downloadTicketTtlMs: 3000,
      pendingGraceMs: 0,
      downloadUrlTtlMs: base.downloadUrlTtlMs,
    });
    expect(overridden.limits).toEqual({ ...base.limits, siteBytes: 0 });
    expect([...(overridden.allowedEmails ?? [])]).toEqual(["a@example.com"]);
    expect(applyTestOverrides(base, new Headers({ [MODEL_CLOUD_TEST_HEADER]: '{"storage":"off"}' }), true).storage).toBeNull();

    for (const value of ["{", '{"limits":{"everything":0}}']) {
      expect(() => applyTestOverrides(base, new Headers({ [MODEL_CLOUD_TEST_HEADER]: value }), true)).toThrow(ValidationError);
    }
  });
});
