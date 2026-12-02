import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { request as httpRequest } from "node:http";
import path from "node:path";

import type { APIResponse } from "@playwright/test";

import type {
  ModelCloudUsage,
  ModelDownloadResponse,
  ModelLibraryResponse,
  ReserveModelResponse,
} from "@/lib/model-cloud/contract";
import { MODEL_CLOUD_TEST_HEADER, type ModelCloudTestOverrides } from "@/lib/model-cloud/testing";

import { type ArtikinApi, expectApiError, expectJson } from "../fixtures/api-client";
import { requireFeatures } from "../fixtures/features";
import { RUNTIME } from "../fixtures/runtime";
import { expect, test } from "../fixtures/test";
import { PROJECT_ROOT } from "../helpers/project-files";

/**
 * Model cloud library — security and concurrency (S6's QA pass of ADR-073; TEST_PLAN §4.27
 * MCL-16…20, MCL-28, MCL-29; ARCHITECTURE §9.11, §12, §13). Complements S3's
 * `model-cloud-api.spec.ts` with what an attacker or a busy browser would try: the same file kept by
 * two accounts, another account's fallback ticket, parallel requests at every limit, the single-use
 * ticket under parallel fetches, other sites starting a download or a preflight, attacker-chosen
 * bytes served from the site's origin, error bodies and (opt-in, `E2E_SERVER_LOG`) the server log,
 * upload links that outlive their reservation (known issue MC-1), tampered links and a chunked
 * upload past its cap. Runs on the local storage adapter (`MODEL_STORAGE=local`), on localhost.
 */

const MIB = 1024 * 1024;
// The site's counters live in the shared E2E database: lift the site caps unless a test sets one.
const SITE_UNLIMITED = { siteBytes: 1e15, siteUploadsPerMonth: 1e9, siteDownloadBytesPerMonth: 1e15 };

type UploadReservation = Extract<ReserveModelResponse, { status: "upload" }>;

function randomId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function request(size: number, id = randomId(), name = "Probe.vrm") {
  return { id, name, format: "vrm", size };
}

/** The model API as one account sees it, with E2E overrides (`x-artikin-test-model-cloud`). */
class Library {
  constructor(
    readonly api: ArtikinApi,
    readonly overrides: ModelCloudTestOverrides = {},
  ) {}

  with(overrides: ModelCloudTestOverrides): Library {
    return new Library(this.api, {
      ...this.overrides,
      ...overrides,
      limits: { ...this.overrides.limits, ...overrides.limits },
    });
  }

  headers(extra: Record<string, string> = {}): Record<string, string> {
    const limits = { ...SITE_UNLIMITED, ...this.overrides.limits };
    return { [MODEL_CLOUD_TEST_HEADER]: JSON.stringify({ ...this.overrides, limits }), ...extra };
  }

  list(): Promise<APIResponse> {
    return this.api.raw("GET", "/api/models", { headers: this.headers() });
  }

  async usage(): Promise<ModelCloudUsage> {
    const library = await expectJson<ModelLibraryResponse>(await this.list(), 200);
    if (!library.enabled) throw new Error("The model library is off");
    return library.usage;
  }

  reserve(body: unknown): Promise<APIResponse> {
    return this.api.raw("POST", "/api/models", { data: body, headers: this.headers() });
  }

  async reserveUpload(body: { size: number }): Promise<UploadReservation> {
    return expectJson<UploadReservation>(await this.reserve(body), 201);
  }

  put(url: string, bytes: Buffer, headers: Record<string, string>): Promise<APIResponse> {
    return this.api.raw("PUT", url, { data: bytes, headers });
  }

  complete(id: string): Promise<APIResponse> {
    return this.api.raw("POST", `/api/models/${id}/complete`, { data: {}, headers: this.headers() });
  }

  download(id: string, site = "same-origin"): Promise<APIResponse> {
    return this.api.raw("GET", `/api/models/${id}/download`, {
      headers: this.headers({ "sec-fetch-site": site }),
    });
  }

  async link(id: string): Promise<ModelDownloadResponse> {
    return expectJson<ModelDownloadResponse>(await this.download(id), 200);
  }

  fetch(url: string, site = "same-origin"): Promise<APIResponse> {
    return this.api.raw("GET", url, { headers: this.headers({ "sec-fetch-site": site }) });
  }

  remove(id: string): Promise<APIResponse> {
    return this.api.raw("DELETE", `/api/models/${id}`, { headers: this.headers() });
  }

  /** Reserves, uploads and completes `bytes` under `id`; returns the id. */
  async store(bytes: Buffer, id = randomId(), name = "Probe.vrm"): Promise<string> {
    const { upload } = await this.reserveUpload(request(bytes.length, id, name));
    expect((await this.put(upload.url, bytes, upload.headers)).status(), "PUT").toBe(200);
    await expectJson(await this.complete(id), 200);
    return id;
  }
}

const statusesOf = (responses: readonly APIResponse[]) =>
  responses.map((response) => response.status()).sort((a, b) => a - b);

const param = (url: string, name: string) => new URL(url, RUNTIME.baseURL).searchParams.get(name);

/** A `PUT` whose body is sent in chunks (no `Content-Length`): the cap must hold while streaming. */
function chunkedPut(
  path: string,
  headers: Record<string, string>,
  chunks: readonly Buffer[],
): Promise<number> {
  return new Promise((resolve, reject) => {
    let status = 0;
    const put = httpRequest(
      new URL(path, RUNTIME.baseURL),
      { method: "PUT", headers: { ...headers, "transfer-encoding": "chunked" } },
      (response) => {
        status = response.statusCode ?? 0;
        response.resume();
        response.on("end", () => resolve(status));
      },
    );
    // The server may answer and close the connection before the last chunk is written.
    put.on("error", (error) => (status ? resolve(status) : reject(error)));
    for (const chunk of chunks) put.write(chunk);
    put.end();
  });
}

/** Server log written since `from`, read once it has been quiet for 450 ms. */
async function logSince(file: string, from: number): Promise<string> {
  let size = statSync(file).size;
  for (let quiet = 0; quiet < 3; ) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    const next = statSync(file).size;
    quiet = next === size ? quiet + 1 : 0;
    size = next;
  }
  return readFileSync(file).subarray(from, size).toString("utf8");
}

// Server internals an error body must never show (storage paths and keys, stack frames).
const INTERNALS = [/model-blobs/, /pglite/i, /models\//, /[A-Za-z]:\\\\/, /\bat \S+ \(/, /\.[cm]?[jt]s:\d+:\d+/];

test.describe("Model cloud library — security and concurrency", () => {
  test.beforeEach(() => requireFeatures("modelCloudApi"));

  test("MCL-16 the same file kept by two accounts stays two private copies; another account's ticket opens nothing @p0", async ({
    signedInApi,
    otherApi,
  }) => {
    const a = new Library(signedInApi.api);
    const b = new Library(otherApi.api);
    const id = randomId();
    const mine = Buffer.alloc(8, 0xa1);
    const theirs = Buffer.alloc(8, 0xb2);
    await a.store(mine, id);
    const aLink = await a.link(id);

    // B asks to keep "the same" file: its own reservation and storage key, never A's copy.
    const reserved = await b.reserveUpload(request(8, id));
    const keyPattern = new RegExp(`^models/[^/]+/${id}\\.glb$`);
    expect(param(reserved.upload.url, "key")).toMatch(keyPattern);
    expect(param(aLink.url, "key")).toMatch(keyPattern);
    expect(param(reserved.upload.url, "key"), "B's storage key").not.toBe(param(aLink.url, "key"));
    expect((await b.put(reserved.upload.url, theirs, reserved.upload.headers)).status()).toBe(200);
    await expectJson(await b.complete(id), 200);
    expect(await (await a.fetch(aLink.url)).body(), "A's bytes are untouched").toEqual(mine);
    expect(await (await b.fetch((await b.link(id)).url)).body(), "B gets its own bytes").toEqual(theirs);

    // A's fallback ticket in B's session opens nothing and isn't used up.
    const fresh = await a.link(id);
    await expectApiError(await b.fetch(fresh.fallbackUrl), 404, "NOT_FOUND");
    const fallback = await a.fetch(fresh.fallbackUrl);
    expect(fallback.status(), "A's ticket still works, once").toBe(200);
    expect(await fallback.body()).toEqual(mine);

    // B deletes its copy: A's row and file stay.
    expect((await b.remove(id)).status()).toBe(204);
    await expectApiError(await b.download(id), 404, "NOT_FOUND");
    expect(await (await a.fetch((await a.link(id)).url)).body(), "A's copy after B's delete").toEqual(mine);
  });

  test("MCL-17 parallel requests never pass a limit: models, bytes, monthly uploads and downloads @p0", async ({
    signedInApi,
    otherApi,
  }) => {
    test.setTimeout(120_000);
    const a = new Library(signedInApi.api);
    const b = new Library(otherApi.api);
    const reserved: { library: Library; id: string }[] = [];
    const race = async (library: Library, bodies: { id: string; size: number }[]) => {
      const responses = await Promise.all(bodies.map((body) => library.reserve(body)));
      responses.forEach((response, index) => {
        const body = bodies[index];
        if (response.status() === 201 && body) reserved.push({ library, id: body.id });
      });
      return responses;
    };
    try {
      // Models: 4 kept, then 8 reservations at once — exactly one more fits.
      const kept: string[] = [];
      for (let n = 0; n < 4; n += 1) kept.push(await a.store(Buffer.alloc(1, n)));
      const count = await race(a, Array.from({ length: 8 }, () => request(1)));
      expect(statusesOf(count), "8 parallel reservations at 4 of 5 models").toEqual([
        201,
        ...Array<number>(7).fill(409),
      ]);
      for (const response of count.filter((r) => r.status() === 409)) {
        const refused = await expectApiError(response, 409, "MODEL_LIMIT_REACHED");
        expect(refused.error.details).toEqual({ kind: "count", limit: 5, count: 5 });
      }
      expect((await a.usage()).models).toBe(5);

      // Bytes: 10 bytes allowed, six parallel 3-byte reservations — exactly three fit.
      const tenBytes = b.with({ limits: { userBytes: 10 } });
      const bytes = await race(tenBytes, Array.from({ length: 6 }, () => request(3)));
      expect(statusesOf(bytes), "6 × 3 bytes against 10").toEqual([201, 201, 201, 409, 409, 409]);
      for (const response of bytes.filter((r) => r.status() === 409)) {
        const refused = await expectApiError(response, 409, "MODEL_LIMIT_REACHED");
        expect(refused.error.details).toMatchObject({ kind: "bytes", limit: 10 });
      }
      expect((await b.usage()).bytes).toBe(9);

      // Monthly uploads: two left, six parallel reservations — exactly two fit (only that limit binds).
      const used = (await b.usage()).uploadsThisMonth;
      const twoLeft = b.with({
        limits: { userModels: 100, userBytes: 1e12, userUploadsPerMonth: used + 2 },
      });
      const uploads = await race(twoLeft, Array.from({ length: 6 }, () => request(1)));
      expect(statusesOf(uploads), "6 reservations with 2 uploads left").toEqual([
        201, 201, 429, 429, 429, 429,
      ]);
      for (const response of uploads.filter((r) => r.status() === 429)) {
        const refused = await expectApiError(response, 429, "MODEL_UPLOAD_QUOTA_REACHED");
        expect(refused.error.details).toMatchObject({ scope: "user", limit: used + 2 });
      }
      expect((await b.usage()).uploadsThisMonth).toBe(used + 2);

      // Monthly download bytes: 2 bytes left, six parallel downloads of a 1-byte model — exactly two.
      const already = (await a.usage()).downloadBytesThisMonth;
      const twoBytesLeft = a.with({ limits: { userDownloadBytesPerMonth: already + 2 } });
      const target = kept[0] ?? "";
      const downloads = await Promise.all(
        Array.from({ length: 6 }, () => twoBytesLeft.download(target)),
      );
      expect(statusesOf(downloads), "6 downloads of 1 byte with 2 bytes left").toEqual([
        200, 200, 429, 429, 429, 429,
      ]);
      for (const response of downloads.filter((r) => r.status() === 429)) {
        await expectApiError(response, 429, "MODEL_DOWNLOAD_QUOTA_REACHED");
      }
      expect((await a.usage()).downloadBytesThisMonth).toBe(already + 2);
    } finally {
      // Reservations hold their place for an hour; give them back to the shared E2E database.
      for (const { library, id } of reserved) await library.remove(id);
    }
  });

  test("MCL-18 a fallback ticket streams once under parallel fetches, for one model only; a newer download replaces it @p0", async ({
    signedInApi,
  }) => {
    const a = new Library(signedInApi.api);
    const bytes = Buffer.from("glTF-probe-0123456789abcdef");
    const x = await a.store(bytes);
    const y = await a.store(Buffer.alloc(5, 9));
    const older = await a.link(x);
    const newer = await a.link(x);
    const ticket = param(newer.fallbackUrl, "ticket") ?? "";
    expect(ticket, "a fresh ticket per download").not.toBe(param(older.fallbackUrl, "ticket"));
    await expectApiError(await a.fetch(older.fallbackUrl), 404, "NOT_FOUND");

    // A ticket opens only its own model; empty, missing, overlong or altered tickets open nothing.
    for (const url of [
      `/api/models/${y}/content?ticket=${encodeURIComponent(ticket)}`,
      `/api/models/${x}/content?ticket=`,
      `/api/models/${x}/content`,
      `/api/models/${x}/content?ticket=${"a".repeat(4096)}`,
      `/api/models/${x}/content?ticket=${encodeURIComponent(`${ticket}'--`)}`,
      `/api/models/${x}/content?ticket=${encodeURIComponent(ticket.toUpperCase())}`,
    ]) {
      await expectApiError(await a.fetch(url), 404, "NOT_FOUND");
    }

    // Six parallel fetches of the ticket: exactly one stream.
    const race = await Promise.all(Array.from({ length: 6 }, () => a.fetch(newer.fallbackUrl)));
    expect(statusesOf(race), "6 parallel fetches of one ticket").toEqual([200, 404, 404, 404, 404, 404]);
    expect(await race.find((response) => response.status() === 200)?.body()).toEqual(bytes);
    expect((await a.usage()).downloadBytesThisMonth, "the fallback isn't counted again").toBe(
      2 * bytes.length,
    );
  });

  test("MCL-19 other sites can't start a download or pass a preflight; stored bytes are served inert @p1", async ({
    signedInApi,
  }) => {
    const a = new Library(signedInApi.api);
    const html = Buffer.from("<!doctype html><script>alert(document.domain)</script>");
    const id = await a.store(html);
    for (const site of ["cross-site", "same-site"]) {
      await expectApiError(await a.download(id, site), 403, "FORBIDDEN");
    }
    const link = await a.link(id);
    for (const site of ["cross-site", "same-site"]) {
      await expectApiError(await a.fetch(link.fallbackUrl, site), 403, "FORBIDDEN");
    }
    for (const url of [link.url, link.fallbackUrl]) {
      const response = await a.fetch(url);
      expect(response.status(), `${url.split("?")[0]}: the refused tries used nothing up`).toBe(200);
      expect(response.headers()["content-type"]).toBe("model/gltf-binary");
      expect(response.headers()["x-content-type-options"]).toBe("nosniff");
      expect(response.headers()["cache-control"]).toBe("private, no-store");
      expect(await response.body()).toEqual(html);
    }

    // The uploader can't choose the type the file is served with.
    const typed = request(html.length);
    const reserved = await a.reserveUpload(typed);
    const put = await a.put(reserved.upload.url, html, {
      ...reserved.upload.headers,
      "content-type": "text/html",
    });
    test.info().annotations.push({ type: "info", description: `PUT as text/html → ${put.status()}` });
    if (put.status() === 200) {
      await expectJson(await a.complete(typed.id), 200);
      const served = await a.fetch((await a.link(typed.id)).url);
      expect(served.headers()["content-type"]).toBe("model/gltf-binary");
    } else {
      expect(put.status(), "a refused PUT is a client error").toBeGreaterThanOrEqual(400);
      expect(put.status()).toBeLessThan(500);
    }

    // No route answers another site's preflight: its JSON POST, DELETE or PUT never starts.
    for (const [path, method] of [
      ["/api/models", "POST"],
      [`/api/models/${id}`, "DELETE"],
      [`/api/models/${id}/complete`, "POST"],
      [reserved.upload.url, "PUT"],
    ] as const) {
      const preflight = await a.api.request.fetch(path, {
        method: "OPTIONS",
        headers: {
          origin: "https://evil.example",
          "access-control-request-method": method,
          "access-control-request-headers": "content-type",
        },
      });
      const allow = Object.keys(preflight.headers()).filter((name) => name.startsWith("access-control-allow"));
      expect(allow, `${method} ${path.split("?")[0]}: CORS headers for another site`).toEqual([]);
    }
  });

  test("MCL-28 an upload link stores nothing uncounted once its reservation is gone @p1", async ({
    signedInApi,
  }) => {
    test.fail(
      true,
      "Known issue MC-1 (S6 QA, 2026-12-02; S3 to fix): an upload link keeps working after its reservation is deleted, refused (422) or replaced by a smaller one, and the bytes it stores aren't counted. Remove this line with the fix.",
    );
    test.skip(RUNTIME.external, "Reads the local adapter's folder of the server Playwright started");
    const a = new Library(signedInApi.api);
    const session = await signedInApi.api.getSession();
    const folder = path.join(
      PROJECT_ROOT,
      process.env.MODEL_STORAGE_DIR ?? ".data/model-blobs",
      "models",
      String(session?.user.id ?? "unknown"),
    );
    const storedBytes = () =>
      existsSync(folder)
        ? readdirSync(folder)
            .filter((file) => file.endsWith(".glb"))
            .reduce((sum, file) => sum + statSync(path.join(folder, file)).size, 0)
        : 0;
    const check = async (step: string) =>
      expect.soft(storedBytes(), `${step}: bytes in storage ≤ bytes counted`).toBeLessThanOrEqual(
        (await a.usage()).bytes,
      );
    const statuses: string[] = [];

    // 1. Reserve, delete the reservation, then use its link.
    const deleted = request(64);
    const first = await a.reserveUpload(deleted);
    expect((await a.remove(deleted.id)).status()).toBe(204);
    statuses.push(`PUT after DELETE ${(await a.put(first.upload.url, Buffer.alloc(64, 1), first.upload.headers)).status()}`);
    await check("PUT after DELETE");

    // 2. A size mismatch removes the row and the file; then the link is used again.
    const refused = request(64);
    const second = await a.reserveUpload(refused);
    expect((await a.put(second.upload.url, Buffer.alloc(1), second.upload.headers)).status()).toBe(200);
    await expectApiError(await a.complete(refused.id), 422, "MODEL_SIZE_MISMATCH");
    statuses.push(`PUT after 422 ${(await a.put(second.upload.url, Buffer.alloc(64, 2), second.upload.headers)).status()}`);
    await check("PUT after a size mismatch");

    // 3. The same id reserved again at 1 byte; the first, larger link is still used.
    const replaced = request(64);
    const large = await a.reserveUpload(replaced);
    await a.reserveUpload({ ...replaced, size: 1 });
    statuses.push(`PUT to the replaced link ${(await a.put(large.upload.url, Buffer.alloc(64, 3), large.upload.headers)).status()}`);
    await check("PUT to a replaced reservation's link");
    test.info().annotations.push({ type: "info", description: statuses.join(", ") });
  });

  test("MCL-29 signed storage links fail closed; a chunked upload can't pass its cap @p1", async ({
    signedInApi,
  }) => {
    const a = new Library(signedInApi.api);
    const capped = request(16);
    const instruction = await a.reserveUpload(capped);
    const { url, headers } = instruction.upload;
    const key = param(url, "key") ?? "";
    const folder = key.slice(0, key.lastIndexOf("/"));
    const variant = (name: string, value: string | null) => {
      const target = new URL(url, RUNTIME.baseURL);
      if (value === null) target.searchParams.delete(name);
      else target.searchParams.set(name, value);
      return `${target.pathname}${target.search}`;
    };
    for (const tampered of [
      variant("sig", null),
      variant("sig", "A"),
      variant("sig", "A".repeat((param(url, "sig") ?? "").length || 43)),
      variant("exp", String(Date.now() + 86_400_000)),
      variant("key", `${folder}/../${capped.id}.glb`),
      variant("key", `${folder}\\${capped.id}.glb`),
      variant("key", `${folder}/${capped.id}.glb:stream`),
      variant("key", `${folder}/CON.glb`),
      variant("key", `${key}\n`),
      variant("op", "get"),
    ]) {
      await expectApiError(await a.put(tampered, Buffer.alloc(16), headers), 403, "FORBIDDEN");
    }

    // 20 bytes in chunks (no Content-Length) against the 16-byte cap: refused, nothing kept.
    const status = await chunkedPut(url, headers, [Buffer.alloc(10, 1), Buffer.alloc(10, 2)]);
    expect(status, "a streamed body past the cap").toBe(413);
    await expectApiError(await a.complete(capped.id), 409, "MODEL_UPLOAD_INCOMPLETE");
    expect((await a.put(url, Buffer.alloc(16, 3), headers)).status(), "the right size still uploads").toBe(200);
    await expectJson(await a.complete(capped.id), 200);
  });

  test("MCL-20 error bodies and the server log carry no internals, names, e-mail addresses, tickets or signatures @p1", async ({
    signedInApi,
    otherApi,
  }, testInfo) => {
    const logFile = process.env.E2E_SERVER_LOG;
    const logStart = logFile && existsSync(logFile) ? statSync(logFile).size : null;
    const marker = `Probe-${randomId().slice(0, 12)}`;
    const name = `${marker}.vrm`;
    const a = new Library(signedInApi.api);
    const b = new Library(otherApi.api);
    const id = await a.store(Buffer.alloc(12, 4), randomId(), name);
    const link = await a.link(id);
    const pendingBody = request(8, randomId(), name);
    const pending = await a.reserveUpload(pendingBody);
    const mismatch = request(8, randomId(), name);
    const mismatchUpload = await a.reserveUpload(mismatch);
    const short = await a.put(mismatchUpload.upload.url, Buffer.alloc(5), mismatchUpload.upload.headers);
    expect(short.status()).toBe(200);

    const secrets = [
      signedInApi.user.email,
      otherApi.user.email,
      param(link.url, "sig") ?? "",
      param(link.fallbackUrl, "ticket") ?? "",
      param(pending.upload.url, "sig") ?? "",
    ].filter(Boolean);
    // [what, response, may the body name the model? (only to its own account)]
    const errors: [string, APIResponse, boolean][] = [
      ["another account's model", await b.download(id), false],
      ["another account's ticket", await b.fetch(link.fallbackUrl), false],
      ["another account completes", await b.complete(id), false],
      ["a tampered link", await a.fetch(link.url.replace(/sig=[\w-]+/, "sig=AAAA")), false],
      ["a cross-site download", await a.download(id, "cross-site"), false],
      ["not uploaded yet", await a.complete(pendingBody.id), true],
      ["a different size", await a.complete(mismatch.id), true],
      ["past the upload cap", await a.put(pending.upload.url, Buffer.alloc(9), pending.upload.headers), false],
      ["too large", await a.reserve(request(200 * MIB + 1, randomId(), name)), true],
      ["an invalid name", await a.reserve(request(8, randomId(), "bad\u0007name.vrm")), true],
      ["no uploads left", await a.with({ limits: { userUploadsPerMonth: 0 } }).reserve(request(8, randomId(), name)), true],
      ["no storage", await a.with({ storage: "off" }).download(id), false],
    ];
    const seen: string[] = [];
    for (const [what, response, ownName] of errors) {
      const text = await response.text();
      seen.push(`${what} ${response.status()}`);
      expect(response.status(), what).toBeGreaterThanOrEqual(400);
      expect(response.status(), what).toBeLessThan(600);
      const body = JSON.parse(text) as { error?: Record<string, unknown> };
      expect(Object.keys(body), `${what}: only an error object`).toEqual(["error"]);
      expect(
        Object.keys(body.error ?? {}).filter((key) => !["code", "message", "details"].includes(key)),
        `${what}: error fields`,
      ).toEqual([]);
      for (const secret of secrets) expect(text, `${what} shows ${secret}`).not.toContain(secret);
      if (!ownName) expect(text, `${what} names the model`).not.toContain(marker);
      for (const pattern of INTERNALS) expect(text, `${what}: ${pattern}`).not.toMatch(pattern);
    }
    testInfo.annotations.push({ type: "info", description: `Error bodies checked — ${seen.join(", ")}` });

    if (!logFile || logStart === null) {
      testInfo.annotations.push({
        type: "info",
        description: "Server log not checked: needs E2E_SERVER_LOG (a server whose stdout and stderr go to that file)",
      });
      return;
    }
    const log = await logSince(logFile, logStart);
    const lines = log.split(/\r?\n/).filter(Boolean);
    testInfo.annotations.push({
      type: "info",
      description: `Server log: ${lines.length} lines; model id logged: ${log.includes(id) ? "yes" : "no"}`,
    });
    for (const secret of [marker, ...secrets]) {
      expect(log, `the server log shows ${secret}`).not.toContain(secret);
    }
  });
});
