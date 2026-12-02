import { randomBytes } from "node:crypto";
import { link, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";

import { afterAll, describe, expect, it, vi } from "vitest";

import { createLocalModelStorage } from "./local-storage";

// `local-storage` uses the HTTP helpers, which import the session module; no session is involved.
vi.mock("@/lib/auth/session", () => ({ getRouteSession: vi.fn() }));
// Lets a test take hard links away (some volumes have none).
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, link: vi.fn(actual.link) };
});

const DIR = path.join(".data", `vitest-model-blobs-${process.pid}-${randomBytes(4).toString("hex")}`);
const ORIGIN = "http://localhost:3003";
const KEY = `models/ana/${"cd".repeat(32)}.glb`;
const NOW = Date.parse("2026-12-02T10:00:00.000Z");

let now = NOW;
const storage = createLocalModelStorage({ dir: DIR, secret: "test-secret-for-local-model-storage", now: () => now });

function put(url: string, body: BodyInit | null, headers: Record<string, string> = {}) {
  return storage.handle(new Request(`${ORIGIN}${url}`, { method: "PUT", body, headers, ...(body instanceof ReadableStream ? { duplex: "half" } : {}) } as RequestInit));
}

const get = (url: string) => storage.handle(new Request(`${ORIGIN}${url}`));

async function errorCode(response: Response): Promise<string> {
  return ((await response.json()) as { error: { code: string } }).error.code;
}

describe("local model storage", () => {
  afterAll(async () => {
    await rm(DIR, { recursive: true, force: true });
  });

  it("uploads through a signed same-origin link and serves the file through another", async () => {
    const upload = await storage.createUpload(KEY, 5, new Date(NOW + 60_000));
    expect(upload).toMatchObject({ method: "PUT", headers: { "content-type": "model/gltf-binary" }, expiresAt: new Date(NOW + 60_000).toISOString() });
    expect(upload.url).toMatch(/^\/api\/model-storage\?op=put&key=models%2Fana%2F[0-9a-f]{64}\.glb&max=5&exp=\d+&sig=[\w-]+$/);

    const stored = await put(upload.url, new Uint8Array([1, 2, 3, 4, 5]), upload.headers);
    expect(stored.status).toBe(200);
    expect(await readFile(path.join(DIR, ...KEY.split("/")))).toEqual(Buffer.from([1, 2, 3, 4, 5]));
    expect(await storage.stat(KEY)).toEqual({ size: 5 });

    // Never overwrites: a second upload to the same key is refused.
    const again = await put(upload.url, new Uint8Array([9]));
    expect(again.status).toBe(409);

    const download = await get(await storage.createDownloadUrl(KEY, new Date(NOW + 60_000)));
    expect(download.status).toBe(200);
    expect(download.headers.get("content-type")).toBe("model/gltf-binary");
    expect(download.headers.get("cache-control")).toBe("private, no-store");
    expect(new Uint8Array(await download.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4, 5]));

    await storage.remove([KEY]);
    expect(await storage.stat(KEY)).toBeNull();
    expect(await storage.read(KEY)).toBeNull();
  });

  it("refuses tampered, mismatched and expired links with 403", async () => {
    const upload = await storage.createUpload(KEY, 5, new Date(NOW + 60_000));
    const download = await storage.createDownloadUrl(KEY, new Date(NOW + 60_000));
    const tampered = [
      upload.url.replace("max=5", "max=500"),
      upload.url.replace("models%2Fana%2F", "models%2Fben%2F"),
      upload.url.replace(/sig=[\w-]+/, "sig=AAAA"),
      upload.url.replace("op=put", "op=get"),
      upload.url.replace(/&sig=[\w-]+/, ""),
      upload.url.replace("models%2Fana%2F", "..%2F..%2F"),
    ];
    for (const url of tampered) {
      const response = await put(url, new Uint8Array([1]));
      expect(response.status, url).toBe(403);
      expect(await errorCode(response)).toBe("FORBIDDEN");
    }
    // A download link can't upload, and an upload link can't download.
    expect((await put(download, new Uint8Array([1]))).status).toBe(403);
    expect((await get(upload.url)).status).toBe(403);

    now = NOW + 60_000;
    expect((await put(upload.url, new Uint8Array([1]))).status).toBe(403);
    expect((await get(download)).status).toBe(403);
    now = NOW;
    expect(await storage.stat(KEY)).toBeNull();
  });

  it("caps an upload at the announced size, declared or streamed, and keeps nothing", async () => {
    const upload = await storage.createUpload(KEY, 4, new Date(NOW + 60_000));
    const declared = await put(upload.url, new Uint8Array(5));
    expect(declared.status).toBe(413);
    expect(await errorCode(declared)).toBe("PAYLOAD_TOO_LARGE");

    const chunks = [new Uint8Array(3), new Uint8Array(3)];
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = chunks.shift();
        if (chunk) controller.enqueue(chunk);
        else controller.close();
      },
    });
    const streamed = await put(upload.url, stream);
    expect(streamed.status).toBe(413);
    expect(await storage.stat(KEY)).toBeNull();

    // A smaller file is stored as is; completing compares the sizes.
    expect((await put(upload.url, new Uint8Array(3))).status).toBe(200);
    expect(await storage.stat(KEY)).toEqual({ size: 3 });
    await storage.remove([KEY]);
  });

  it("keeps the first of two parallel uploads and refuses the other with 409", async () => {
    const key = `models/ana/${"ef".repeat(32)}.glb`;
    const folder = path.join(DIR, "models", "ana");
    const partials = async () => (await readdir(folder)).filter((name) => name.endsWith(".part"));
    const upload = await storage.createUpload(key, 4, new Date(NOW + 60_000));
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Two halves with a pause between them, so both uploads are past the "already stored?" check.
    const held = (byte: number) => {
      let sent = 0;
      return new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (sent === 1) await gate;
          if (sent === 2) {
            controller.close();
            return;
          }
          sent += 1;
          controller.enqueue(new Uint8Array(2).fill(byte));
        },
      });
    };
    const uploads = [put(upload.url, held(1)), put(upload.url, held(2))];
    await vi.waitFor(async () => expect(await partials()).toHaveLength(2));
    release();
    const responses = await Promise.all(uploads);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const refused = responses.find((response) => response.status === 409);
    expect(refused && (await errorCode(refused))).toBe("CONFLICT");
    expect([Buffer.alloc(4, 1), Buffer.alloc(4, 2)]).toContainEqual(await readFile(path.join(DIR, ...key.split("/"))));
    expect(await partials()).toEqual([]);
    await storage.remove([key]);
  });

  it("falls back to an exclusive copy where hard links aren't available", async () => {
    const key = `models/ana/${"ab".repeat(32)}.glb`;
    const upload = await storage.createUpload(key, 3, new Date(NOW + 60_000));
    vi.mocked(link).mockRejectedValueOnce(Object.assign(new Error("operation not permitted"), { code: "EPERM" }));
    expect((await put(upload.url, new Uint8Array([4, 5, 6]))).status).toBe(200);
    expect(await readFile(path.join(DIR, ...key.split("/")))).toEqual(Buffer.from([4, 5, 6]));
    expect((await readdir(path.join(DIR, "models", "ana"))).filter((name) => name.endsWith(".part"))).toEqual([]);
    await storage.remove([key]);
  });
});
