import { describe, expect, it } from "vitest";

import {
  MODEL_CLOUD_MAX_FILE_BYTES,
  ModelDownloadResponseSchema,
  ModelLibraryResponseSchema,
  ModelUploadRequestSchema,
  ReserveModelResponseSchema,
  modelCompletePath,
} from "./contract";
import { ModelCloudTestOverridesSchema } from "./testing";

const ID = "ab".repeat(32);
const LATER = "2026-12-02T10:30:00.000Z";

describe("model cloud contract", () => {
  it("normalizes the upload request like the scene's model reference", () => {
    expect(ModelUploadRequestSchema.parse({ id: ID.toUpperCase(), name: "  Hero.vrm ", format: "vrm", size: 1234 })).toEqual({
      id: ID,
      name: "Hero.vrm",
      format: "vrm",
      size: 1234,
    });
    for (const bad of [
      { id: "ab".repeat(31), name: "x", format: "vrm", size: 1 },
      { id: ID, name: "two\nlines", format: "vrm", size: 1 },
      { id: ID, name: "x", format: "fbx", size: 1 },
      { id: ID, name: "x", format: "glb", size: 0 },
      { id: ID, name: "x", format: "glb", size: 1.5 },
    ]) {
      expect(ModelUploadRequestSchema.safeParse(bad).success).toBe(false);
    }
    // The file limit is answered with 413 by the server, so the schema itself accepts larger sizes.
    expect(ModelUploadRequestSchema.safeParse({ id: ID, name: "x", format: "glb", size: MODEL_CLOUD_MAX_FILE_BYTES + 1 }).success).toBe(true);
  });

  it("only accepts https:// URLs or same-origin paths in transfer instructions", () => {
    const upload = (url: string) =>
      ReserveModelResponseSchema.safeParse({ status: "upload", upload: { method: "PUT", url, headers: {}, expiresAt: LATER } }).success;
    expect(upload("https://blob.example.com/models/x.glb?sig=1")).toBe(true);
    expect(upload("/api/model-storage?op=put")).toBe(true);
    for (const url of ["http://blob.example.com/x", "//evil.example/x", "/\\evil.example/x", "javascript:alert(1)", ""]) {
      expect(upload(url)).toBe(false);
    }
    const download = { url: "https://blob.example.com/x", size: 10, name: "Hero", format: "vrm", expiresAt: LATER };
    expect(ModelDownloadResponseSchema.safeParse({ ...download, fallbackUrl: `/api/models/${ID}/content?ticket=t` }).success).toBe(true);
    expect(ModelDownloadResponseSchema.safeParse({ ...download, fallbackUrl: "https://elsewhere.example/x" }).success).toBe(false);
  });

  it("describes a disabled library without any other field", () => {
    expect(ModelLibraryResponseSchema.parse({ enabled: false })).toEqual({ enabled: false });
    expect(modelCompletePath(ID)).toBe(`/api/models/${ID}/complete`);
  });

  it("rejects unknown keys in the E2E override header", () => {
    expect(ModelCloudTestOverridesSchema.parse({ limits: { siteBytes: 0 }, allowedEmails: [" Ana@Example.com "] })).toEqual({
      limits: { siteBytes: 0 },
      allowedEmails: ["ana@example.com"],
    });
    expect(ModelCloudTestOverridesSchema.safeParse({ limits: { everything: 0 } }).success).toBe(false);
    expect(ModelCloudTestOverridesSchema.safeParse({ storage: "local" }).success).toBe(false);
  });
});
