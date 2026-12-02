import "server-only";

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { constants as fsConstants, createReadStream, createWriteStream } from "node:fs";
import { copyFile, link, mkdir, rm, stat as statFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform, type TransformCallback } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";

import { MODEL_CLOUD_CONTENT_TYPE } from "@/lib/model-cloud/contract";

import { AppError, ForbiddenError, NotFoundError, PayloadTooLargeError } from "../errors";
import { discardRequestBody, toErrorResponse } from "../http";
import { isModelStorageKey, storageUnavailable, type ModelStorage, type UploadInstruction } from "./storage";

/**
 * Local model storage for development and E2E (ADR-073; `MODEL_STORAGE=local`, never on Vercel).
 * Files live under a directory (`MODEL_STORAGE_DIR`, default `.data/model-blobs`, git-ignored) at
 * their storage key. Transfer instructions point at the site's own route
 * (`/api/model-storage`) with a short-lived HMAC signature over the operation, key, size cap and
 * expiry, keyed from `BETTER_AUTH_SECRET`; like a presigned Blob URL, the signature is the only
 * authorization. Uploads stream to a temporary file, are capped at the declared size and never
 * overwrite a stored file — the same rules as the Vercel Blob instructions.
 */

/** The local adapter's route (`src/app/api/model-storage/route.ts`). */
export const LOCAL_MODEL_STORAGE_PATH = "/api/model-storage";

type Operation = "put" | "get";

export interface LocalModelStorageOptions {
  /** Directory of the stored files. */
  dir: string;
  /** Secret the signing key is derived from (`BETTER_AUTH_SECRET`). */
  secret: string;
  /** Clock in milliseconds (tests). */
  now?: () => number;
}

export interface LocalModelStorage extends ModelStorage {
  readonly kind: "local";
  /** Serves a signed `PUT` (upload) or `GET` (download) of the local route. */
  handle(request: Request): Promise<Response>;
}

const NO_STORE = { "Cache-Control": "private, no-store" } as const;

function invalidLink(): ForbiddenError {
  return new ForbiddenError("This storage link is invalid or has expired. Start again from Artikin.");
}

function tooLarge(maxBytes: number, bytes?: number): PayloadTooLargeError {
  return new PayloadTooLargeError("The file is larger than the model it was announced as.", {
    field: "body",
    maxBytes,
    ...(bytes === undefined ? {} : { bytes }),
  });
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR");
}

function isExistingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "EEXIST";
}

function alreadyStored(): AppError {
  return new AppError("CONFLICT", 409, "This model file is already stored.");
}

/**
 * Puts a finished upload in place without ever replacing a stored file: a hard link fails if the
 * name exists (atomic, also on Windows), so of two parallel uploads one wins and the other gets
 * `409`. Volumes without hard links fall back to an exclusive copy.
 */
async function publish(partial: string, file: string): Promise<void> {
  try {
    await link(partial, file);
    return;
  } catch (error) {
    if (isExistingFile(error)) throw alreadyStored();
  }
  try {
    await copyFile(partial, file, fsConstants.COPYFILE_EXCL);
  } catch (error) {
    if (isExistingFile(error)) throw alreadyStored();
    throw error;
  }
}

export function createLocalModelStorage({ dir, secret, now = Date.now }: LocalModelStorageOptions): LocalModelStorage {
  const signingKey = createHmac("sha256", secret).update("artikin:model-storage:v1").digest();

  const signature = (op: Operation, key: string, max: string, exp: string) =>
    createHmac("sha256", signingKey).update(`${op}\n${key}\n${max}\n${exp}`).digest("base64url");

  function signedPath(op: Operation, key: string, max: number, expiresAt: Date): string {
    const params = new URLSearchParams({ op, key, max: String(max), exp: String(expiresAt.getTime()) });
    params.set("sig", signature(op, key, String(max), String(expiresAt.getTime())));
    return `${LOCAL_MODEL_STORAGE_PATH}?${params.toString()}`;
  }

  /** Checks a signed link; any tampering or an expired link → 403. */
  function verify(request: Request, op: Operation): { key: string; max: number } {
    const params = new URL(request.url).searchParams;
    const key = params.get("key") ?? "";
    const max = params.get("max") ?? "";
    const exp = params.get("exp") ?? "";
    const given = Buffer.from(params.get("sig") ?? "");
    if (params.get("op") !== op || !isModelStorageKey(key) || !/^\d{1,16}$/.test(max) || !/^\d{1,16}$/.test(exp)) {
      throw invalidLink();
    }
    const expected = Buffer.from(signature(op, key, max, exp));
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw invalidLink();
    if (Number(exp) <= now()) throw invalidLink();
    return { key, max: Number(max) };
  }

  function fileOf(key: string): string {
    if (!isModelStorageKey(key)) throw new Error("Invalid model storage key");
    return path.join(dir, ...key.split("/"));
  }

  async function stat(key: string): Promise<{ size: number } | null> {
    try {
      const info = await statFile(fileOf(key));
      return info.isFile() ? { size: info.size } : null;
    } catch (error) {
      if (isMissingFile(error)) return null;
      throw storageUnavailable("stat", error);
    }
  }

  async function read(key: string): Promise<{ body: ReadableStream<Uint8Array>; size: number } | null> {
    const info = await stat(key);
    if (!info) return null;
    const body = Readable.toWeb(createReadStream(fileOf(key))) as unknown as ReadableStream<Uint8Array>;
    return { body, size: info.size };
  }

  async function receive(request: Request): Promise<Response> {
    const { key, max } = verify(request, "put");
    const declared = Number(request.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > max) throw tooLarge(max, declared);
    const file = fileOf(key);
    if (await stat(key)) throw alreadyStored();
    await mkdir(path.dirname(file), { recursive: true });
    const partial = `${file}.${randomBytes(6).toString("hex")}.part`;
    let received = 0;
    const limiter = new Transform({
      transform(chunk: Buffer, _encoding: BufferEncoding, callback: TransformCallback) {
        received += chunk.length;
        if (received > max) callback(tooLarge(max));
        else callback(null, chunk);
      },
    });
    try {
      if (request.body) {
        const source = Readable.fromWeb(request.body as unknown as NodeReadableStream<Uint8Array>);
        await pipeline(source, limiter, createWriteStream(partial, { flags: "wx" }));
      } else {
        await writeFile(partial, new Uint8Array(0), { flag: "wx" });
      }
      await publish(partial, file);
    } finally {
      await rm(partial, { force: true });
    }
    return Response.json({ pathname: key, size: received }, { status: 200, headers: NO_STORE });
  }

  async function send(request: Request): Promise<Response> {
    const { key } = verify(request, "get");
    const object = await read(key);
    if (!object) throw new NotFoundError("Model file not found.");
    return new Response(object.body, {
      status: 200,
      headers: { ...NO_STORE, "Content-Type": MODEL_CLOUD_CONTENT_TYPE, "Content-Length": String(object.size) },
    });
  }

  return {
    kind: "local",

    async createUpload(key, size, expiresAt): Promise<UploadInstruction> {
      return {
        method: "PUT",
        url: signedPath("put", key, size, expiresAt),
        headers: { "content-type": MODEL_CLOUD_CONTENT_TYPE },
        expiresAt: expiresAt.toISOString(),
      };
    },

    async createDownloadUrl(key, expiresAt) {
      return signedPath("get", key, 0, expiresAt);
    },

    stat,
    read,

    async remove(keys) {
      for (const key of keys) await rm(fileOf(key), { force: true });
    },

    async handle(request) {
      let response: Response;
      try {
        response = request.method === "PUT" ? await receive(request) : await send(request);
      } catch (error) {
        response = toErrorResponse(error, request);
      }
      // Unread upload bytes would otherwise break the connection's next request (LIM-07).
      await discardRequestBody(request);
      return response;
    },
  };
}
