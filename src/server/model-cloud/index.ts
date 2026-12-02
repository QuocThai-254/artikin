import "server-only";

import { randomBytes } from "node:crypto";

import { db as appDb } from "@/lib/db";

import { applyTestOverrides, getModelCloudConfig, type ModelCloudConfig } from "./config";
import { createVercelBlobStorage } from "./blob-storage";
import { createLocalModelStorage, type LocalModelStorage } from "./local-storage";
import { createModelCloudService, type ModelCloudService } from "./service";
import type { ModelStorage } from "./storage";

/**
 * Wiring of the model cloud library (ADR-073) for the route handlers. The Blob adapter is created
 * only for a `vercel-blob` configuration and loads its SDK on first use, so development, tests and
 * E2E (local or off) never load it.
 */

const FALLBACK_SECRET = Symbol.for("artikin.modelStorage.fallbackSecret");

/**
 * Signing secret of the local adapter: `BETTER_AUTH_SECRET`, else one random secret per process
 * (on `globalThis`, because Next.js may evaluate this module once per route).
 */
function localSigningSecret(): string {
  const configured = process.env.BETTER_AUTH_SECRET?.trim();
  if (configured) return configured;
  const holder = globalThis as typeof globalThis & { [FALLBACK_SECRET]?: string };
  holder[FALLBACK_SECRET] ??= randomBytes(32).toString("hex");
  return holder[FALLBACK_SECRET];
}

let localStorage: LocalModelStorage | undefined;
let blobStorage: ModelStorage | undefined;

/** The local adapter when the server is configured for it (`MODEL_STORAGE=local`), else `null`. */
export function getLocalModelStorage(config: ModelCloudConfig = getModelCloudConfig()): LocalModelStorage | null {
  if (config.storage !== "local") return null;
  localStorage ??= createLocalModelStorage({ dir: config.localDir, secret: localSigningSecret() });
  return localStorage;
}

function storageFor(config: ModelCloudConfig): ModelStorage | null {
  if (config.storage === "local") return getLocalModelStorage(config);
  if (config.storage === "vercel-blob") {
    blobStorage ??= createVercelBlobStorage();
    return blobStorage;
  }
  return null;
}

/** The service for one request; E2E builds may adjust the configuration per request (`config.ts`). */
export function getModelCloudService(request: Request): ModelCloudService {
  const config = applyTestOverrides(getModelCloudConfig(), request.headers);
  return createModelCloudService({ db: appDb, config, storage: storageFor(config) });
}
