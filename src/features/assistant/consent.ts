/**
 * The assistant's one-time disclosure (PROJECT §16): accepted once per browser for a given set of
 * AI providers (a new provider asks again). Stored in localStorage; nothing is sent anywhere.
 */

export const ASSISTANT_CONSENT_KEY = "artikin:assistant-consent:v1";

function consentValue(providers: readonly string[]): string {
  return JSON.stringify([...providers].sort());
}

export function hasAssistantConsent(providers: readonly string[], storage: Pick<Storage, "getItem"> | null = safeStorage()): boolean {
  try {
    return storage?.getItem(ASSISTANT_CONSENT_KEY) === consentValue(providers);
  } catch {
    return false;
  }
}

export function saveAssistantConsent(providers: readonly string[], storage: Pick<Storage, "setItem"> | null = safeStorage()): void {
  try {
    storage?.setItem(ASSISTANT_CONSENT_KEY, consentValue(providers));
  } catch {
    // Private mode or storage disabled: the disclosure shows again next time.
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
