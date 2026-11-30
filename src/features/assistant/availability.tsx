"use client";

import { createContext, type ReactNode, useContext } from "react";

import { ASSISTANT_DISABLED, type AssistantAvailability } from "./contract";

/**
 * Whether the AI assistant is configured on this server, passed by the editor pages (computed at
 * build time for `/editor`, per request for `/editor/[workspaceId]`). Without a provider the
 * assistant's toolbar button and panel are never rendered.
 */
const AssistantAvailabilityContext = createContext<AssistantAvailability>(ASSISTANT_DISABLED);

export function AssistantAvailabilityProvider({ value, children }: { value: AssistantAvailability; children: ReactNode }) {
  return <AssistantAvailabilityContext.Provider value={value}>{children}</AssistantAvailabilityContext.Provider>;
}

export function useAssistantAvailability(): AssistantAvailability {
  return useContext(AssistantAvailabilityContext);
}
