import { OWN_KEY_PATTERN } from "./contract";

/**
 * The user's own Gemini key in the browser (PROJECT F16, ARCHITECTURE §9.13 "Own key"). By
 * default it lives in memory and `sessionStorage` (gone when the tab closes); with "Remember on
 * this device" in `localStorage` instead. Removing it clears all three. It leaves the browser only
 * as the `X-Artikin-AI-Key` header of the assistant's own requests.
 */

export const OWN_KEY_STORAGE_KEY = "artikin:assistant-own-key:v1";

export interface StoredOwnKey {
  key: string;
  /** Kept in `localStorage` (this device) rather than for this tab only. */
  remember: boolean;
}

let memory: StoredOwnKey | null = null;

function storageOf(kind: "local" | "session"): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return kind === "local" ? window.localStorage : window.sessionStorage;
  } catch {
    return null; // storage disabled
  }
}

function read(kind: "local" | "session"): string | null {
  try {
    const value = storageOf(kind)?.getItem(OWN_KEY_STORAGE_KEY) ?? null;
    return value !== null && OWN_KEY_PATTERN.test(value) ? value : null;
  } catch {
    return null;
  }
}

function write(kind: "local" | "session", value: string | null): void {
  try {
    const storage = storageOf(kind);
    if (value === null) storage?.removeItem(OWN_KEY_STORAGE_KEY);
    else storage?.setItem(OWN_KEY_STORAGE_KEY, value);
  } catch {
    // Private mode or a full quota: the key stays in memory for this page.
  }
}

/** The saved key: memory first, then this tab's session, then this device. */
export function loadOwnKey(): StoredOwnKey | null {
  if (memory) return memory;
  const session = read("session");
  if (session) return (memory = { key: session, remember: false });
  const local = read("local");
  return local ? (memory = { key: local, remember: true }) : null;
}

export function saveOwnKey(key: string, remember: boolean): StoredOwnKey {
  memory = { key, remember };
  write(remember ? "local" : "session", key);
  write(remember ? "session" : "local", null);
  return memory;
}

/** Forgets the key everywhere: memory, this tab and this device. */
export function clearOwnKey(): void {
  memory = null;
  write("session", null);
  write("local", null);
}

/** "••••1a2b": enough to recognise a key, never the key. */
export function maskOwnKey(key: string): string {
  return `••••${key.slice(-4)}`;
}

/** Test helper: forget the in-memory copy (storage is cleared by the test itself). */
export function resetOwnKeyMemoryForTests(): void {
  memory = null;
}
