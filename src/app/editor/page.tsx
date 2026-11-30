import type { Metadata } from "next";

import { AssistantAvailabilityProvider } from "@/features/assistant/availability";
import { GuestEditor } from "@/features/editor/persistence/guest-editor";
import { getAssistantAvailability } from "@/server/assistant/config";

export const metadata: Metadata = {
  title: "Editor",
  description: "Pose a 3D mannequin, light it with bulbs and export a reference image — no account needed.",
};

/**
 * Guest editor (PROJECT F13): the scene is kept as a draft in this browser; "Save to cloud" (S4).
 * The page is static, so the assistant's availability (F16) is decided at build time: adding an AI
 * key takes a rebuild (Vercel: redeploy).
 */
export default function EditorPage() {
  return (
    <AssistantAvailabilityProvider value={getAssistantAvailability()}>
      <GuestEditor />
    </AssistantAvailabilityProvider>
  );
}
