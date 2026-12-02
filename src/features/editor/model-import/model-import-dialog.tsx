"use client";

import { FileUp, Loader2, Shapes, ShieldCheck } from "lucide-react";
import { type DragEvent, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { MAX_PROPS_PER_SCENE } from "@/lib/config";
import {
  LARGE_MODEL_BYTES,
  MAX_MODEL_SIZE_LABEL,
  ModelImportError,
  checkModelFileSize,
  formatModelSize,
} from "@/lib/model-import/format";
import { useReturnFocus } from "../hooks/use-return-focus";
import { useEditorStore } from "../store/context";
import { addFigureWithModel, applyModelToFigure } from "./apply-model";
import {
  accountRoomProblem,
  ensureCloudLibrary,
  isCloudEnabled,
  keepCopyPreference,
  keepModelInAccount,
  setKeepCopyPreference,
  useCloudLibrary,
} from "./cloud-state";
import {
  IMPORT_STAGE_LABELS,
  type ImportStage,
  STATIC_IMPORT_STAGE_LABELS,
  importModelFile,
  importStaticModelFile,
} from "./pipeline";
import { addStaticModel, replacePropModel } from "./static/static-actions";
import { type ImportTarget, modelImportUi, useModelImportUi } from "./ui-state";

const STAGES: ImportStage[] = ["read", "check", "hash", "load", "store"];

/** Errors that mean "can't be posed": the file can still be shown as a static model (ADR-074). */
const UNPOSABLE_CODES = new Set(["NO_SKELETON", "UNSUPPORTED_RIG"]);

export const STATIC_MODEL_SUMMARY =
  "It keeps the pose it has in the file: you can place, turn and scale it, light it and lock it, but not pose it.";

/** "Import your own model": file drop / picker, rights confirmation, progress and errors. */
export function ModelImportDialog() {
  const target = useModelImportUi((s) => s.importTarget);
  const [busy, setBusy] = useState(false);
  const returnFocus = useReturnFocus(target !== null);
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(o) => !o && !busy && modelImportUi.getState().closeImport()}
    >
      <DialogContent
        data-testid="model-import-dialog"
        className="sm:max-w-lg"
        onCloseAutoFocus={returnFocus}
      >
        {target && <ImportForm target={target} onBusyChange={setBusy} />}
      </DialogContent>
    </Dialog>
  );
}

/** Dialog body; mounted per opening, so its state starts fresh every time. */
function ImportForm({
  target,
  onBusyChange,
}: {
  target: ImportTarget;
  onBusyChange: (busy: boolean) => void;
}) {
  const store = useEditorStore();
  const [file, setFile] = useState<File | null>(null);
  const [rights, setRights] = useState(false);
  const [stage, setStage] = useState<ImportStage | null>(null);
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [keepCopy, setKeepCopy] = useState(keepCopyPreference);
  // Static model (ADR-074): asked for, or chosen after a file turned out not to be posable.
  const [asStatic, setAsStatic] = useState(
    target.kind === "new-static" || target.kind === "static",
  );
  const inputRef = useRef<HTMLInputElement>(null);
  const rightsId = useId();
  const copyId = useId();
  const busy = stage !== null;
  // The account copy is offered only when the server says the account can keep models.
  const cloudOn = useCloudLibrary(isCloudEnabled);
  const roomProblem = useCloudLibrary((s) =>
    file && cloudOn ? accountRoomProblem(file.size, s) : null,
  );
  const uploadCopy = cloudOn && keepCopy && !roomProblem;

  useEffect(() => {
    void ensureCloudLibrary();
  }, []);

  useEffect(() => {
    onBusyChange(busy);
  }, [busy, onBusyChange]);

  const choose = (picked: File | null | undefined) => {
    if (!picked || busy) return;
    setError(null);
    try {
      checkModelFileSize(picked.size);
    } catch (err) {
      setFile(null);
      if (err instanceof ModelImportError) setError({ code: err.code, message: err.message });
      return;
    }
    setFile(picked);
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    choose(e.dataTransfer.files?.[0]);
  };

  const submit = async (staticModel = asStatic) => {
    if (!file || !rights || busy) return;
    setError(null);
    try {
      if (staticModel) {
        await submitStatic(file);
        return;
      }
      const { ref, asset } = await importModelFile(file, setStage);
      if (target.kind === "figure") {
        if (!applyModelToFigure(store, target.mannequinId, ref, asset.proportions)) {
          throw new ModelImportError(
            "LOAD_FAILED",
            "The model was saved on this device, but the figure is locked.",
          );
        }
      } else if (!addFigureWithModel(store, ref, asset.proportions)) {
        throw new ModelImportError(
          "LOAD_FAILED",
          "The model was saved on this device, but no figure could be added (the scene is full).",
        );
      }
      const noFingers = asset.missingBones.some((b) => b.endsWith("IndexProximal"));
      // The local import is done; the account copy uploads in the background (Body model shows it).
      if (uploadCopy) void keepModelInAccount(ref.id, file);
      toast.success(
        uploadCopy
          ? `“${ref.name}” is ready — a private copy is uploading to your account.`
          : `“${ref.name}” is ready — it stays on this device.`,
        {
          description: noFingers
            ? "This model has no finger bones, so hand poses won't show on it."
            : undefined,
        },
      );
      modelImportUi.getState().closeImport();
    } catch (err) {
      setError({
        code: err instanceof ModelImportError ? err.code : "LOAD_FAILED",
        message:
          err instanceof Error && err.message ? err.message : "The model could not be imported.",
      });
    } finally {
      setStage(null);
    }
  };

  /** Imports the file as a static model: a new one, or the file of an existing one (re-import). */
  const submitStatic = async (picked: File) => {
    const { ref, asset } = await importStaticModelFile(picked, setStage);
    if (target.kind === "static") {
      if (!replacePropModel(store, target.propId, ref, asset.size)) {
        throw new ModelImportError(
          "LOAD_FAILED",
          "The model was saved on this device, but this static model is locked.",
        );
      }
    } else if (!addStaticModel(store, ref, asset.size)) {
      throw new ModelImportError(
        "LOAD_FAILED",
        `The model was saved on this device, but no static model could be added: a scene holds up to ${MAX_PROPS_PER_SCENE}, and none can be added while the pose is locked.`,
      );
    }
    if (uploadCopy) void keepModelInAccount(ref.id, picked);
    const kept = uploadCopy
      ? "a private copy is uploading to your account."
      : "it stays on this device.";
    toast.success(
      target.kind === "static"
        ? `“${ref.name}” is ready — ${kept}`
        : `“${ref.name}” was added as a static model — ${kept}`,
      { description: STATIC_MODEL_SUMMARY },
    );
    modelImportUi.getState().closeImport();
  };

  const labels = asStatic ? STATIC_IMPORT_STAGE_LABELS : IMPORT_STAGE_LABELS;

  return (
    <>
      <DialogHeader>
        <DialogTitle>{asStatic ? "Import a static model" : "Import your own model"}</DialogTitle>
        <DialogDescription>
          {asStatic ? (
            <>
              A GLB or VRM shown as it is, up to {MAX_MODEL_SIZE_LABEL}, with or without a skeleton.{" "}
              {STATIC_MODEL_SUMMARY} It is stored
              {cloudOn ? " in this browser." : " only in this browser."}
            </>
          ) : (
            <>
              A VRM (1.0 or 0.x) or a GLB with a humanoid skeleton, up to {MAX_MODEL_SIZE_LABEL}. It
              follows the figure&apos;s pose, presets and lights, and is stored
              {cloudOn ? " in this browser." : " only in this browser."}
            </>
          )}
        </DialogDescription>
      </DialogHeader>

      <div
        data-testid="model-import-dropzone"
        data-dragging={dragging || undefined}
        onDragOver={(e) => {
          e.preventDefault();
          if (!busy) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-border px-4 py-6 text-center transition-colors data-[dragging]:border-primary data-[dragging]:bg-primary/5"
      >
        <FileUp aria-hidden className="size-6 text-muted-foreground" />
        {file ? (
          <p className="text-sm">
            <span className="font-medium break-all">{file.name}</span>{" "}
            <span className="text-muted-foreground">· {formatModelSize(file.size)}</span>
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Drop a .vrm or .glb file here</p>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
        >
          {file ? "Choose another file…" : "Choose file…"}
        </Button>
        <input
          ref={inputRef}
          type="file"
          accept=".vrm,.glb,model/gltf-binary"
          data-testid="model-import-file-input"
          aria-label="Model file"
          className="sr-only"
          tabIndex={-1}
          onChange={(e) => {
            choose(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
      </div>

      {file && file.size > LARGE_MODEL_BYTES && (
        <p
          data-testid="model-import-large-note"
          role="status"
          className="rounded-md border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-sm text-amber-200"
        >
          Large file ({formatModelSize(file.size)}). Importing can take a while and can need up to
          ten times its size in memory (mostly for textures), so it may fail on phones and tablets —
          close other tabs first.
        </p>
      )}

      <label htmlFor={rightsId} className="flex items-start gap-2 text-sm">
        <input
          id={rightsId}
          type="checkbox"
          data-testid="model-import-rights"
          className="mt-0.5 size-4 shrink-0 accent-primary"
          checked={rights}
          disabled={busy}
          onChange={(e) => setRights(e.target.checked)}
        />
        <span>
          I own this model or have permission to use it.
          {cloudOn ? "" : " It stays on this device and is never uploaded."}
        </span>
      </label>

      {cloudOn && (
        <div className="flex flex-col gap-1">
          <label htmlFor={copyId} className="flex items-start gap-2 text-sm">
            <input
              id={copyId}
              type="checkbox"
              data-testid="model-import-cloud-copy"
              className="mt-0.5 size-4 shrink-0 accent-primary"
              checked={uploadCopy}
              disabled={busy || roomProblem !== null}
              onChange={(e) => {
                setKeepCopy(e.target.checked);
                setKeepCopyPreference(e.target.checked);
              }}
            />
            <span>
              Keep a private copy in my account — it opens on your other devices; only you can
              access it.
              {file && !roomProblem ? ` Uploads ${formatModelSize(file.size)}.` : ""}
            </span>
          </label>
          {roomProblem && (
            <p data-testid="model-import-cloud-room" className="pl-6 text-xs text-muted-foreground">
              {roomProblem} The model stays on this device.
            </p>
          )}
        </div>
      )}

      {busy && (
        <div
          data-testid="model-import-progress"
          data-stage={stage}
          role="status"
          aria-live="polite"
          className="flex flex-col gap-1 text-sm"
        >
          {STAGES.map((s) => {
            const index = STAGES.indexOf(s);
            const current = STAGES.indexOf(stage);
            return (
              <div
                key={s}
                className={`flex items-center gap-2 ${index > current ? "text-muted-foreground/60" : index < current ? "text-muted-foreground" : "font-medium"}`}
              >
                {index === current ? (
                  <Loader2 aria-hidden className="size-3.5 animate-spin" />
                ) : (
                  <span aria-hidden className="inline-block size-3.5 text-center">
                    {index < current ? "✓" : "·"}
                  </span>
                )}
                {labels[s]}
              </div>
            );
          })}
        </div>
      )}

      {error && (
        <p
          data-testid="model-import-error"
          data-code={error.code}
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm"
        >
          {error.message}
        </p>
      )}

      {error && !asStatic && !busy && file && UNPOSABLE_CODES.has(error.code) && (
        <div
          data-testid="model-import-static-offer"
          className="flex flex-col gap-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm"
        >
          <p>You can still import it as a static model. {STATIC_MODEL_SUMMARY}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            data-testid="model-import-static"
            disabled={!rights}
            onClick={() => {
              setAsStatic(true);
              void submit(true);
            }}
          >
            <Shapes /> Import as a static model
          </Button>
        </div>
      )}

      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <ShieldCheck aria-hidden className="mt-px size-3.5 shrink-0" />
        {cloudOn ? (
          <span>
            Saved workspaces keep only a reference to the model. A private copy is stored in your
            account so the model opens on your other devices; no picture of it is uploaded, so
            workspace thumbnails aren&apos;t updated while a scene shows an imported model. Without
            a copy, other devices show {asStatic ? "a box in its place" : "the mannequin"} until you
            import the same file there.
          </span>
        ) : (
          <span>
            Saved workspaces keep only a reference to the model — neither the file nor any picture
            of it is uploaded, so workspace thumbnails aren&apos;t updated while a scene shows an
            imported model. On another device{" "}
            {asStatic ? "a box shows where it stands" : "the figure shows the mannequin"} until you
            import the same file there.
          </span>
        )}
      </p>

      <DialogFooter>
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => modelImportUi.getState().closeImport()}
        >
          Cancel
        </Button>
        <Button
          data-testid="model-import-submit"
          disabled={!file || !rights || busy}
          onClick={() => void submit()}
        >
          {busy ? "Importing…" : "Import"}
        </Button>
      </DialogFooter>
    </>
  );
}
