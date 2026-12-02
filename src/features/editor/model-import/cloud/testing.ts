/**
 * Test-only fake of the account model library (S8): answers the browser client's `fetch` calls with
 * the shapes of `@/lib/model-cloud/contract` and stands in for `XMLHttpRequest` uploads. Never
 * imported by app code.
 */

import { vi } from "vitest";

import { MODEL_CLOUD_DEFAULT_LIMITS, type CloudModel } from "@/lib/model-cloud/contract";

type Format = CloudModel["format"];

interface Upload {
  name: string;
  format: Format;
  size: number;
  bytes: Uint8Array | null;
}

export interface FakeCloudOptions {
  enabled?: boolean;
  /** The direct storage URL fails like a CORS/network error (the fallback must be used). */
  directDownloadFails?: boolean;
  /** Bytes served instead of the stored ones (a damaged copy). */
  corruptDownload?: boolean;
  /** File downloads never finish (until aborted). */
  holdDownload?: boolean;
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const apiError = (status: number, code: string, message: string) =>
  json(status, { error: { code, message } });

/** A fake server with one account; install with `install()`, remove with `vi.unstubAllGlobals()`. */
export function createFakeCloud(options: FakeCloudOptions = {}) {
  const models = new Map<string, { model: CloudModel; bytes: Uint8Array }>();
  const pending = new Map<string, Upload>();
  const requests: string[] = [];
  /** Failures by route key ("reserve", "put", "complete", "download"), used up in order. */
  const failures = new Map<string, (Response | "network")[]>();
  let uploadsThisMonth = 0;

  const usage = () => ({
    models: models.size + pending.size,
    bytes:
      [...models.values()].reduce((s, m) => s + m.model.size, 0) +
      [...pending.values()].reduce((s, u) => s + u.size, 0),
    uploadsThisMonth,
    downloadBytesThisMonth: 0,
    resetsAt: "2027-01-01T00:00:00.000Z",
  });
  const limits = {
    models: MODEL_CLOUD_DEFAULT_LIMITS.userModels,
    bytes: MODEL_CLOUD_DEFAULT_LIMITS.userBytes,
    fileBytes: 200 * 1024 * 1024,
    uploadsPerMonth: MODEL_CLOUD_DEFAULT_LIMITS.userUploadsPerMonth,
    downloadBytesPerMonth: MODEL_CLOUD_DEFAULT_LIMITS.userDownloadBytesPerMonth,
  };
  const failure = (key: string) => {
    const f = failures.get(key)?.shift();
    // A Response body can be read once: hand out a copy.
    return f instanceof Response ? f.clone() : f;
  };
  const expires = () => new Date(Date.now() + 30 * 60_000).toISOString();

  const fetch = vi.fn(
    async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = (init.method ?? "GET").toUpperCase();
      requests.push(`${method} ${url}`);
      const item = /^\/api\/models\/([0-9a-f]{64})(\/complete|\/download)?$/.exec(url);
      if (url === "/api/models" && method === "GET") {
        if (options.enabled === false) return json(200, { enabled: false });
        const list = [...models.values()].map((m) => m.model).reverse();
        return json(200, { enabled: true, models: list, usage: usage(), limits });
      }
      if (url === "/api/models" && method === "POST") {
        const f = failure("reserve");
        if (f === "network") throw new TypeError("Failed to fetch");
        if (f) return f;
        const body = JSON.parse(String(init.body)) as {
          id: string;
          name: string;
          format: Format;
          size: number;
        };
        const ready = models.get(body.id);
        if (ready) return json(200, { status: "ready", model: ready.model });
        if (!pending.has(body.id)) uploadsThisMonth += 1;
        pending.set(body.id, {
          name: body.name,
          format: body.format,
          size: body.size,
          bytes: pending.get(body.id)?.bytes ?? null,
        });
        return json(201, {
          status: "upload",
          upload: {
            method: "PUT",
            url: `/api/model-storage?id=${body.id}`,
            headers: { "content-type": "model/gltf-binary" },
            expiresAt: expires(),
          },
        });
      }
      if (item && item[2] === "/complete" && method === "POST") {
        const f = failure("complete");
        if (f && f !== "network") return f;
        const id = item[1];
        const ready = models.get(id);
        if (ready) return json(200, { model: ready.model });
        const upload = pending.get(id);
        if (!upload?.bytes)
          return apiError(409, "MODEL_UPLOAD_INCOMPLETE", "The file hasn't arrived yet.");
        if (upload.bytes.byteLength !== upload.size) {
          pending.delete(id);
          return apiError(422, "MODEL_SIZE_MISMATCH", "The stored file has the wrong size.");
        }
        const model: CloudModel = {
          id,
          name: upload.name,
          format: upload.format,
          size: upload.size,
          createdAt: new Date().toISOString(),
        };
        models.set(id, { model, bytes: upload.bytes });
        pending.delete(id);
        return json(200, { model });
      }
      if (item && item[2] === "/download" && method === "GET") {
        const f = failure("download");
        if (f && f !== "network") return f;
        const stored = models.get(item[1]);
        if (!stored) return apiError(404, "NOT_FOUND", "This model isn't in your account.");
        return json(200, {
          url: `https://storage.example.com/${item[1]}`,
          size: stored.model.size,
          name: stored.model.name,
          format: stored.model.format,
          expiresAt: expires(),
          fallbackUrl: `/api/models/${item[1]}/content?ticket=t`,
        });
      }
      const file =
        /^(?:https:\/\/storage\.example\.com\/|\/api\/models\/)([0-9a-f]{64})(?:\/content\?ticket=t)?$/.exec(
          url,
        );
      if (file && method === "GET") {
        if (url.startsWith("https://") && options.directDownloadFails)
          throw new TypeError("Failed to fetch");
        if (options.holdDownload) {
          return new Promise<Response>((_, reject) => {
            init.signal?.addEventListener(
              "abort",
              () => reject(new DOMException("Aborted", "AbortError")),
              { once: true },
            );
          });
        }
        const stored = models.get(file[1]);
        if (!stored) return apiError(404, "NOT_FOUND", "Gone.");
        const bytes = options.corruptDownload
          ? stored.bytes.map((b, i) => (i === 100 ? b ^ 0xff : b))
          : stored.bytes;
        return new Response(bytes as Uint8Array<ArrayBuffer>, {
          status: 200,
          headers: { "content-length": String(bytes.byteLength) },
        });
      }
      if (item && !item[2] && method === "DELETE") {
        models.delete(item[1]);
        return new Response(null, { status: 204 });
      }
      return apiError(404, "NOT_FOUND", `No route for ${method} ${url}`);
    },
  );

  /** `XMLHttpRequest` stand-in: PUTs to `/api/model-storage?id=…` store the Blob's bytes. */
  class FakeXhr {
    method = "";
    url = "";
    withCredentials = false;
    headers: Record<string, string> = {};
    status = 0;
    responseText = "";
    upload: {
      onprogress:
        ((e: { loaded: number; total: number; lengthComputable: boolean }) => void) | null;
    } = { onprogress: null };
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onabort: (() => void) | null = null;
    open(method: string, url: string) {
      this.method = method;
      this.url = url;
    }
    setRequestHeader(name: string, value: string) {
      this.headers[name] = value;
    }
    abort() {
      this.onabort?.();
    }
    send(body: Blob) {
      requests.push(`${this.method} ${this.url}`);
      sent.push({ body, headers: { ...this.headers } });
      void (async () => {
        const f = failure("put");
        if (f === "network") {
          this.onerror?.();
          return;
        }
        if (f) {
          this.status = f.status;
          this.responseText = await f.text();
          this.onload?.();
          return;
        }
        const id = new URLSearchParams(this.url.split("?")[1]).get("id") ?? "";
        const upload = pending.get(id);
        const bytes = new Uint8Array(await body.arrayBuffer());
        this.upload.onprogress?.({
          loaded: bytes.byteLength / 2,
          total: bytes.byteLength,
          lengthComputable: true,
        });
        if (upload) upload.bytes = bytes;
        this.status = upload ? 200 : 403;
        this.onload?.();
      })();
    }
  }
  const sent: { body: Blob; headers: Record<string, string> }[] = [];

  return {
    fetch,
    FakeXhr,
    models,
    pending,
    requests,
    /** Bodies and headers of every upload. */
    sent,
    /** The next `times` requests of that kind answer with `response` (or fail like a dropped connection). */
    failNext(
      route: "reserve" | "put" | "complete" | "download",
      response: Response | "network",
      times = 1,
    ) {
      failures.set(route, [
        ...(failures.get(route) ?? []),
        ...Array.from({ length: times }, () => response),
      ]);
    },
    apiError,
    /** Puts a ready model straight into the account. */
    seed(id: string, bytes: Uint8Array, name: string, format: Format) {
      models.set(id, {
        model: { id, name, format, size: bytes.byteLength, createdAt: new Date().toISOString() },
        bytes,
      });
    },
    install() {
      vi.stubGlobal("fetch", fetch);
      vi.stubGlobal("XMLHttpRequest", FakeXhr);
    },
  };
}
