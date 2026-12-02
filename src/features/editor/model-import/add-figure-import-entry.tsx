"use client";

import { FolderOpen, Shapes, Upload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { MAX_MANNEQUINS_PER_SCENE, MAX_PROPS_PER_SCENE } from "@/lib/config";
import { useEditor, useEditorStore } from "../store/context";
import { isCloudEnabled, useCloudLibrary } from "./cloud-state";
import { modelImportUi } from "./ui-state";

/**
 * "Import your own model" entry of the Add figure dialog: a figure that shows the model, or a static
 * model (ADR-074) for files that can't be posed.
 */
export function AddFigureImportEntry() {
  const store = useEditorStore();
  const full = useEditor((s) => s.scene.mannequins.length >= MAX_MANNEQUINS_PER_SCENE);
  const propsFull = useEditor(
    (s) => s.scene.props.length >= MAX_PROPS_PER_SCENE || s.scene.lock.pose,
  );
  const cloudOn = useCloudLibrary(isCloudEnabled);
  return (
    <div className="flex flex-col gap-2 border-t border-border pt-3">
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          data-testid="add-figure-import-model"
          disabled={full}
          onClick={() => {
            store.getState().setDialog("none");
            modelImportUi.getState().openImport({ kind: "new-figure" });
          }}
        >
          <Upload /> Import your own model…
        </Button>
        <Button
          variant="ghost"
          data-testid="add-figure-local-models"
          disabled={full}
          onClick={() => {
            store.getState().setDialog("none");
            modelImportUi.getState().openLibrary(null);
          }}
        >
          <FolderOpen /> Saved models
        </Button>
        <Button
          variant="ghost"
          data-testid="add-figure-import-static"
          disabled={propsFull}
          onClick={() => {
            store.getState().setDialog("none");
            modelImportUi.getState().openImport({ kind: "new-static" });
          }}
        >
          <Shapes /> Import a static model…
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        {cloudOn
          ? "VRM or GLB humanoids. Files stay in this browser, with an optional private copy in your account."
          : "VRM or GLB humanoids. Files stay in this browser and are never uploaded."}{" "}
        A static model can be any GLB or VRM: it is shown as it is, in its own pose, and can&apos;t
        be posed.
      </p>
    </div>
  );
}
