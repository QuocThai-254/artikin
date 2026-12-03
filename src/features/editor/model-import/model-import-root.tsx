"use client";

import { useEffect, useRef } from "react";
import { toast } from "sonner";

import { useAuthHintState } from "@/components/auth-switch";
import { useEditor, useEditorStore } from "../store/context";
import { cloudLibrary, ensureCloudLibrary, isCloudEnabled, resetCloudLibrary } from "./cloud-state";
import { LocalModelsDialog } from "./local-models-dialog";
import { ModelImportDialog } from "./model-import-dialog";
import { getModelStatus, subscribeModelStatus } from "./model-status";
import { ensureModelLoaded, ensureStaticModelLoaded } from "./pipeline";
import { staticStatusKey } from "./static/static-assets";
import { isModelImportDialogOpen } from "./ui-state";

/**
 * Model import root (mount once inside the editor store provider): loads the models the scene
 * references — figure models and static models' files (ADR-074) — from this browser's storage, else
 * from the signed-in user's account copy, tells the user when one is missing (the figure shows the
 * mannequin, a static model a box, meanwhile), and hosts the import / saved-models dialogs.
 */
export function ModelImportRoot() {
  const refs = useEditor((s) => {
    const seen = new Map<string, string>();
    for (const m of s.scene.mannequins)
      if (m.model && !seen.has(m.model.id)) seen.set(m.model.id, m.model.name);
    return JSON.stringify([...seen.entries()].sort());
  });
  const staticRefs = useEditor((s) => {
    const seen = new Map<string, string>();
    for (const p of s.scene.props) if (!seen.has(p.model.id)) seen.set(p.model.id, p.model.name);
    return JSON.stringify([...seen.entries()].sort());
  });
  const notified = useRef(new Set<string>());
  const authHint = useAuthHintState();
  const store = useEditorStore();

  useEffect(() => {
    // Signing out (here or in another tab) forgets the account's models; no requests for guests.
    if (authHint !== "in") resetCloudLibrary("signed-out");
  }, [authHint]);

  useEffect(() => {
    const entries = JSON.parse(refs) as [string, string][];
    // The account's list tells the Body model section whether a copy is kept (signed in only).
    if (entries.length && authHint === "in") void ensureCloudLibrary();
    for (const [id] of entries) {
      // A download the user cancelled restarts only from its "Download" button.
      const status = getModelStatus(id);
      if (status?.state === "missing" && status.inAccount) continue;
      void ensureModelLoaded(id);
    }
    const check = () => {
      for (const [id, name] of entries) {
        const status = getModelStatus(id);
        if (status?.state !== "missing" || status.inAccount || notified.current.has(id)) continue;
        notified.current.add(id);
        const where = isCloudEnabled(cloudLibrary.getState())
          ? "isn't on this device or in your account"
          : "isn't on this device";
        toast.warning(`“${name}” ${where} — showing the mannequin instead.`, {
          id: `model-missing-${id}`,
          description:
            "The pose is kept. Re-import the file from the figure's properties to see the model here.",
        });
      }
    };
    check();
    return subscribeModelStatus(check);
  }, [refs, authHint]);

  useEffect(() => {
    // Static models' files (ADR-074): the same resolution, under their own status keys.
    const entries = JSON.parse(staticRefs) as [string, string][];
    if (entries.length && authHint === "in") void ensureCloudLibrary();
    for (const [id] of entries) {
      const status = getModelStatus(staticStatusKey(id));
      if (status?.state === "missing" && status.inAccount) continue;
      void ensureStaticModelLoaded(id);
    }
    const check = () => {
      for (const [id, name] of entries) {
        const key = staticStatusKey(id);
        const status = getModelStatus(key);
        if (status?.state !== "missing" || status.inAccount || notified.current.has(key)) continue;
        notified.current.add(key);
        const where = isCloudEnabled(cloudLibrary.getState())
          ? "isn't on this device or in your account"
          : "isn't on this device";
        toast.warning(`“${name}” ${where} — a box shows where it stands.`, {
          id: `model-missing-${key}`,
          description:
            "Its place and size are kept. Re-import the file from the model's properties to see it here.",
        });
      }
    };
    check();
    return subscribeModelStatus(check);
  }, [staticRefs, authHint]);

  useEffect(() => {
    // The editor's shortcuts (window, bubble phase) must not act behind these dialogs: Escape would
    // also clear the selection, Delete remove the figure, L lock the scene. The store's `dialog`
    // state doesn't track them, and Radix closes a dialog on Escape during the capture phase (its
    // content may unmount before the event bubbles), so decide when the event starts (window
    // capture) and stop it on its way back, before it reaches the window (document, bubble phase).
    const owned = new WeakSet<Event>();
    const mark = (event: KeyboardEvent) => {
      if (isModelImportDialogOpen()) owned.add(event);
    };
    const stop = (event: KeyboardEvent) => {
      if (owned.has(event)) event.stopPropagation();
    };
    window.addEventListener("keydown", mark, true);
    document.addEventListener("keydown", stop);
    return () => {
      window.removeEventListener("keydown", mark, true);
      document.removeEventListener("keydown", stop);
    };
  }, []);

  useEffect(() => {
    // Development or NEXT_PUBLIC_E2E=1 builds only: the flag is inlined at build time, so normal
    // production bundles contain no hook code at all (SEC-04).
    if (process.env.NEXT_PUBLIC_E2E !== "1" && process.env.NODE_ENV !== "development") return;
    let off: (() => void) | undefined;
    let cancelled = false;
    void import("./test-hook").then((m) => {
      if (!cancelled) off = m.installModelImportTestHook(store);
    });
    return () => {
      cancelled = true;
      off?.();
    };
  }, [store]);

  return (
    <>
      <ModelImportDialog />
      <LocalModelsDialog />
    </>
  );
}
