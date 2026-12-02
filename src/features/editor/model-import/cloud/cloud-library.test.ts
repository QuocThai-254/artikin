import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createMemoryModelLibrary, sha256Hex } from "@/lib/model-import/storage";
import { generateHumanoidFile } from "@/lib/model-import/testing/humanoid-fixture";

import { getModelAsset, unregisterModelAsset } from "../assets";
import {
  cloudLibrary,
  isInAccount,
  keepModelInAccount,
  refreshCloudLibrary,
  resetCloudLibrary,
} from "../cloud-state";
import { getModelStatus, subscribeModelStatus } from "../model-status";
import {
  cancelModelDownload,
  ensureModelLoaded,
  getModelLibrary,
  importModelFile,
  setModelLibrary,
} from "../pipeline";
import { HASH_MISMATCH_MESSAGE, setModelCloudApi } from "./cloud-library";
import { type FakeCloudOptions, createFakeCloud } from "./testing";

const SIGNED_IN = "artikin_auth=1";

let cloud: ReturnType<typeof createFakeCloud>;
const loaded: string[] = [];

function setUp(options: FakeCloudOptions = {}, cookie = SIGNED_IN) {
  cloud = createFakeCloud(options);
  cloud.install();
  vi.stubGlobal("document", { cookie });
}

/** A generated model file and its id (each test uses its own height, so its own id). */
async function modelFile(height: number) {
  const { bytes, fileName } = generateHumanoidFile({ flavor: "vrm1", height });
  return {
    bytes,
    fileName,
    id: await sha256Hex(bytes),
    file: new File([bytes as Uint8Array<ArrayBuffer>], fileName),
  };
}

function statesOf(id: string): string[] {
  const states: string[] = [];
  subscribeModelStatus(() => {
    const state = getModelStatus(id)?.state;
    if (state && states.at(-1) !== state) states.push(state);
  });
  return states;
}

beforeEach(() => {
  setModelLibrary(createMemoryModelLibrary());
  setModelCloudApi(null);
  resetCloudLibrary();
});

afterEach(() => {
  vi.unstubAllGlobals();
  for (const id of loaded.splice(0)) unregisterModelAsset(id);
});

describe("keep in my account (fetch and XMLHttpRequest mocked)", () => {
  it("reserves, uploads the stored file Blob with exactly the instruction's headers, then completes", async () => {
    setUp();
    const { file, id, bytes } = await modelFile(1.61);
    const { ref } = await importModelFile(file);
    loaded.push(ref.id);
    expect(ref.id).toBe(id);
    await refreshCloudLibrary();
    expect(cloudLibrary.getState().availability).toBe("enabled");

    await expect(keepModelInAccount(id)).resolves.toBe(true);
    expect(isInAccount(id)).toBe(true);
    expect(cloudLibrary.getState().uploads[id]).toBeUndefined();
    expect(cloud.requests.filter((r) => !r.startsWith("GET /api/models"))).toEqual([
      "POST /api/models",
      `PUT /api/model-storage?id=${id}`,
      `POST /api/models/${id}/complete`,
    ]);
    // The Blob itself goes to XHR (the browser streams it from disk), with only the given headers.
    expect(cloud.sent[0].body).toBeInstanceOf(Blob);
    expect(cloud.sent[0].headers).toEqual({ "content-type": "model/gltf-binary" });
    expect([...(cloud.models.get(id)?.bytes ?? [])]).toEqual([...bytes]);
    // The account's usage is read again after the upload.
    await vi.waitFor(() => expect(cloudLibrary.getState().usage?.models).toBe(1));
  });

  it("is instant when the account already has the file (same hash)", async () => {
    setUp();
    const { file, id, bytes, fileName } = await modelFile(1.62);
    loaded.push((await importModelFile(file)).ref.id);
    cloud.seed(id, bytes, fileName, "vrm");
    await expect(keepModelInAccount(id)).resolves.toBe(true);
    expect(cloud.sent).toHaveLength(0);
  });

  it("completes after a failed upload and retries the upload while the file is incomplete", async () => {
    setUp();
    const { file, id } = await modelFile(1.63);
    loaded.push((await importModelFile(file)).ref.id);
    cloud.failNext("put", "network");
    await expect(keepModelInAccount(id)).resolves.toBe(true);
    expect(cloud.requests.filter((r) => r.startsWith("PUT") || r.endsWith("/complete"))).toEqual([
      `PUT /api/model-storage?id=${id}`,
      `POST /api/models/${id}/complete`,
      `PUT /api/model-storage?id=${id}`,
      `POST /api/models/${id}/complete`,
    ]);
    expect(isInAccount(id)).toBe(true);
  });

  it("gives up after three uploads with the storage's message and keeps the local import", async () => {
    setUp();
    const { file, id } = await modelFile(1.64);
    loaded.push((await importModelFile(file)).ref.id);
    cloud.failNext("put", cloud.apiError(500, "INTERNAL", "The storage refused the file."), 3);
    await expect(keepModelInAccount(id)).resolves.toBe(false);
    expect(cloud.sent).toHaveLength(3);
    expect(cloudLibrary.getState().uploads[id]).toEqual({
      state: "failed",
      message: "The storage refused the file.",
    });
    expect(isInAccount(id)).toBe(false);
    expect(await getModelLibrary().has(id)).toBe(true);
    expect(getModelStatus(id)?.state).toBe("ready");
  });

  it("shows the server's message for quotas and limits", async () => {
    setUp();
    const { file, id } = await modelFile(1.65);
    loaded.push((await importModelFile(file)).ref.id);
    const message =
      "You've used this month's 20 uploads to your account. More are possible from 1 January.";
    cloud.failNext("reserve", cloud.apiError(429, "MODEL_UPLOAD_QUOTA_REACHED", message));
    await expect(keepModelInAccount(id)).resolves.toBe(false);
    expect(cloudLibrary.getState().uploads[id]).toEqual({ state: "failed", message });
    expect(cloud.sent).toHaveLength(0);
  });
});

describe("a device without the file (fetch mocked)", () => {
  it("downloads the account's copy with progress, verifies it, keeps it here and shows it", async () => {
    setUp();
    const { id, bytes, fileName } = await modelFile(1.66);
    cloud.seed(id, bytes, fileName, "vrm");
    const states = statesOf(id);
    const progress: number[] = [];
    subscribeModelStatus(() => {
      const s = getModelStatus(id);
      if (s?.state === "downloading" && typeof s.progress === "number") progress.push(s.progress);
    });

    await ensureModelLoaded(id);
    loaded.push(id);
    expect(states).toEqual(["loading", "downloading", "loading", "ready"]);
    expect(progress.at(-1)).toBe(1);
    expect(getModelAsset(id)?.name).toBe(fileName);
    expect((await getModelLibrary().list()).map((m) => m.id)).toEqual([id]);
    expect(cloud.requests).toContain(`GET https://storage.example.com/${id}`);
  });

  it("retries once through the same-origin fallback when the storage URL can't be reached", async () => {
    setUp({ directDownloadFails: true });
    const { id, bytes, fileName } = await modelFile(1.67);
    cloud.seed(id, bytes, fileName, "vrm");
    await ensureModelLoaded(id);
    loaded.push(id);
    expect(getModelStatus(id)?.state).toBe("ready");
    expect(
      cloud.requests.filter(
        (r) => r.includes(id) && r.startsWith("GET") && !r.endsWith("/download"),
      ),
    ).toEqual([`GET https://storage.example.com/${id}`, `GET /api/models/${id}/content?ticket=t`]);
  });

  it("discards a copy whose SHA-256 isn't the model id", async () => {
    setUp({ corruptDownload: true });
    const { id, bytes, fileName } = await modelFile(1.68);
    cloud.seed(id, bytes, fileName, "vrm");
    await ensureModelLoaded(id);
    expect(getModelStatus(id)).toEqual({
      state: "error",
      message: HASH_MISMATCH_MESSAGE,
      retry: true,
    });
    expect(await getModelLibrary().list()).toEqual([]);
  });

  it("stops on Cancel and then offers the download again", async () => {
    setUp({ holdDownload: true });
    const { id, bytes, fileName } = await modelFile(1.69);
    cloud.seed(id, bytes, fileName, "vrm");
    const loading = ensureModelLoaded(id);
    await vi.waitFor(() => expect(getModelStatus(id)?.state).toBe("downloading"));
    cancelModelDownload(id);
    await loading;
    expect(getModelStatus(id)).toEqual({ state: "missing", inAccount: true });
  });

  it("is missing when the account has no copy, and asks nothing when signed out", async () => {
    setUp();
    await ensureModelLoaded("a".repeat(64));
    expect(getModelStatus("a".repeat(64))).toEqual({ state: "missing" });
    expect(cloud.requests).toEqual(["GET /api/models"]);

    vi.unstubAllGlobals();
    setUp({}, "other=1");
    resetCloudLibrary();
    await ensureModelLoaded("b".repeat(64));
    expect(getModelStatus("b".repeat(64))?.state).toBe("missing");
    expect(cloud.fetch).not.toHaveBeenCalled();
  });

  it("stays silent when the server keeps models on devices only", async () => {
    setUp({ enabled: false });
    await refreshCloudLibrary();
    expect(cloudLibrary.getState().availability).toBe("disabled");
    await ensureModelLoaded("c".repeat(64));
    expect(getModelStatus("c".repeat(64))).toEqual({ state: "missing" });
  });
});
