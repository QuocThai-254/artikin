"use client";

import { CloudDownload, CloudOff, CloudUpload, Loader2, Shapes, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { CloudModel } from "@/lib/model-cloud/contract";
import { formatModelSize } from "@/lib/model-import/format";
import type { StoredModelMeta } from "@/lib/model-import/storage";
import type { ModelFormat } from "@/lib/scene";
import { useReturnFocus } from "../hooks/use-return-focus";
import { useEditor, useEditorStore } from "../store/context";
import { addFigureWithModel, applyModelToFigure } from "./apply-model";
import { getModelAsset } from "./assets";
import {
  accountUsageLabel,
  deleteModelFromAccount,
  ensureCloudLibrary,
  isCloudEnabled,
  keepModelInAccount,
  useCloudLibrary,
} from "./cloud-state";
import { getModelStatus, useModelStatus } from "./model-status";
import {
  ensureModelLoaded,
  ensureStaticModelLoaded,
  getModelLibrary,
  removeModelFromDevice,
} from "./pipeline";
import { addStaticModel } from "./static/static-actions";
import { getStaticModelAsset, staticStatusKey } from "./static/static-assets";
import { modelImportUi, useModelImportUi } from "./ui-state";

/** Saved models — on this device and, when signed in, in the account: use, download, keep, remove. */
export function LocalModelsDialog() {
  const library = useModelImportUi((s) => s.library);
  const returnFocus = useReturnFocus(library !== null);
  return (
    <Dialog
      open={library !== null}
      onOpenChange={(o) => !o && modelImportUi.getState().closeLibrary()}
    >
      <DialogContent
        data-testid="local-models-dialog"
        className="sm:max-w-lg"
        onCloseAutoFocus={returnFocus}
      >
        {library && <LocalModelsList mannequinId={library.mannequinId} />}
      </DialogContent>
    </Dialog>
  );
}

interface SavedModel {
  id: string;
  name: string;
  format: ModelFormat;
  size: number;
  /** ISO date of the import (device) or of the account copy. */
  date: string;
  onDevice: boolean;
  inAccount: boolean;
  /** Imported as a static model (ADR-074): offered as one, not for a figure. */
  staticOnly: boolean;
}

function mergeModels(
  local: readonly StoredModelMeta[],
  account: Readonly<Record<string, CloudModel>>,
): SavedModel[] {
  const byId = new Map<string, SavedModel>();
  for (const m of local) {
    byId.set(m.id, {
      id: m.id,
      name: m.name,
      format: m.format,
      size: m.size,
      date: m.importedAt,
      onDevice: true,
      inAccount: false,
      staticOnly: m.usage === "static",
    });
  }
  for (const m of Object.values(account)) {
    const known = byId.get(m.id);
    if (known) known.inAccount = true;
    else
      byId.set(m.id, {
        id: m.id,
        name: m.name,
        format: m.format,
        size: m.size,
        date: m.createdAt,
        onDevice: false,
        inAccount: true,
        staticOnly: false,
      });
  }
  return [...byId.values()].sort((a, b) => b.date.localeCompare(a.date));
}

type Confirm = { id: string; kind: "device" | "account" } | null;

/** What scenes show where the file is missing: figures the mannequin, static models a box. */
function missingLook(model: SavedModel): string {
  return model.staticOnly
    ? "static models using it show a box in their place"
    : "figures using it show the mannequin, and static models a box";
}

const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Dialog body; mounted per opening (reads the lists once, fresh state every time). */
function LocalModelsList({ mannequinId }: { mannequinId: string | null }) {
  const store = useEditorStore();
  const targetName = useEditor((s) =>
    mannequinId ? s.scene.mannequins.find((m) => m.id === mannequinId)?.name : undefined,
  );
  const [local, setLocal] = useState<StoredModelMeta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [reload, setReload] = useState(0);
  const cloudOn = useCloudLibrary(isCloudEnabled);
  const accountModels = useCloudLibrary((s) => s.models);
  const usage = useCloudLibrary((s) => (isCloudEnabled(s) ? accountUsageLabel(s) : null));

  useEffect(() => {
    void ensureCloudLibrary();
  }, []);

  useEffect(() => {
    let cancelled = false;
    getModelLibrary()
      .list()
      .then(
        (list) => {
          if (cancelled) return;
          setLocal(list);
          setError(null);
        },
        (err: unknown) => {
          if (cancelled) return;
          setLocal([]);
          setError(err instanceof Error ? err.message : "Saved models could not be read.");
        },
      );
    return () => {
      cancelled = true;
    };
  }, [reload]);

  const models = useMemo(
    () => (local ? mergeModels(local, cloudOn ? accountModels : {}) : null),
    [local, cloudOn, accountModels],
  );

  /** Loads a model on this device (downloading the account copy if needed); throws with a message. */
  const loadHere = async (model: SavedModel) => {
    await ensureModelLoaded(model.id);
    const asset = getModelAsset(model.id);
    if (!model.onDevice) setReload((n) => n + 1);
    if (!asset) {
      const status = getModelStatus(model.id);
      throw new Error(
        status?.state === "missing"
          ? "The download was cancelled."
          : (status?.message ?? "The model could not be loaded."),
      );
    }
    return asset;
  };

  const run = async (model: SavedModel, action: () => Promise<void>, failure: string) => {
    setBusyId(model.id);
    try {
      await action();
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : failure);
    } finally {
      setBusyId(null);
    }
  };

  const use = (model: SavedModel) =>
    run(
      model,
      async () => {
        const asset = await loadHere(model);
        const ref = {
          source: "local" as const,
          id: model.id,
          name: model.name,
          format: asset.format,
        };
        const ok = mannequinId
          ? applyModelToFigure(store, mannequinId, ref, asset.proportions)
          : addFigureWithModel(store, ref, asset.proportions) !== null;
        if (ok) modelImportUi.getState().closeLibrary();
      },
      "The model could not be loaded.",
    );

  const download = (model: SavedModel) =>
    run(
      model,
      async () => {
        await loadHere(model);
        toast.success(`“${model.name}” is on this device now.`);
      },
      "The model could not be downloaded.",
    );

  /** Adds a static model showing the file (ADR-074); the store explains a full or locked scene. */
  const addStatic = (model: SavedModel) =>
    run(
      model,
      async () => {
        await ensureStaticModelLoaded(model.id);
        if (!model.onDevice) setReload((n) => n + 1);
        const asset = getStaticModelAsset(model.id);
        if (!asset) {
          const status = getModelStatus(staticStatusKey(model.id));
          throw new Error(
            status?.state === "missing"
              ? "The download was cancelled."
              : (status?.message ?? "The model could not be loaded."),
          );
        }
        const ref = {
          source: "local" as const,
          id: model.id,
          name: model.name,
          format: asset.format,
        };
        if (addStaticModel(store, ref, asset.size)) modelImportUi.getState().closeLibrary();
      },
      "The model could not be loaded.",
    );

  const removeHere = (model: SavedModel) =>
    run(
      model,
      async () => {
        await removeModelFromDevice(model.id);
        toast.success(`“${model.name}” was removed from this device.`);
        setConfirm(null);
        setReload((n) => n + 1);
      },
      "The model could not be removed.",
    );

  const deleteFromAccount = (model: SavedModel) =>
    run(
      model,
      async () => {
        await deleteModelFromAccount(model.id);
        toast.success(`“${model.name}” was deleted from your account.`, {
          description: model.onDevice
            ? "It stays on this device."
            : `On other devices ${missingLook(model)}.`,
        });
        setConfirm(null);
      },
      "The model could not be deleted from your account.",
    );

  return (
    <>
      <DialogHeader>
        <DialogTitle>Saved models</DialogTitle>
        <DialogDescription>
          {targetName
            ? `Choose a model for “${targetName}”.`
            : "Choose a model for a new figure, or add one as a static model."}{" "}
          {cloudOn
            ? "Models on this device and in your account."
            : "These files are stored only in this browser."}
        </DialogDescription>
      </DialogHeader>
      {usage && (
        <p data-testid="local-models-usage" className="text-xs text-muted-foreground">
          Your account: {usage}
        </p>
      )}
      {models === null ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 aria-hidden className="size-4 animate-spin" /> Reading saved models…
        </p>
      ) : models.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {error ??
            (cloudOn
              ? "No models on this device or in your account yet."
              : "No models saved on this device yet.")}
        </p>
      ) : (
        <ul className="flex max-h-80 flex-col gap-1.5 overflow-y-auto">
          {models.map((model) => (
            <SavedModelRow
              key={model.id}
              model={model}
              cloudOn={cloudOn}
              busy={busyId !== null}
              working={busyId === model.id}
              confirm={confirm?.id === model.id ? confirm.kind : null}
              onConfirm={(kind) => setConfirm(kind ? { id: model.id, kind } : null)}
              onUse={() => void use(model)}
              onAddStatic={() => void addStatic(model)}
              onDownload={() => void download(model)}
              onKeep={() => void keepModelInAccount(model.id)}
              onRemove={() => void removeHere(model)}
              onDelete={() => void deleteFromAccount(model)}
            />
          ))}
        </ul>
      )}
    </>
  );
}

function SavedModelRow({
  model,
  cloudOn,
  busy,
  working,
  confirm,
  onConfirm,
  onUse,
  onAddStatic,
  onDownload,
  onKeep,
  onRemove,
  onDelete,
}: {
  model: SavedModel;
  cloudOn: boolean;
  busy: boolean;
  working: boolean;
  confirm: "device" | "account" | null;
  onConfirm: (kind: "device" | "account" | null) => void;
  onUse: () => void;
  onAddStatic: () => void;
  onDownload: () => void;
  onKeep: () => void;
  onRemove: () => void;
  onDelete: () => void;
}) {
  const status = useModelStatus(model.id);
  const upload = useCloudLibrary((s) => s.uploads[model.id]);
  const transfer =
    status?.state === "downloading"
      ? `Downloading…${typeof status.progress === "number" ? ` ${Math.round(status.progress * 100)}%` : ""}`
      : upload?.state === "uploading"
        ? `Uploading to your account…${typeof upload.progress === "number" ? ` ${Math.round(upload.progress * 100)}%` : ""}`
        : null;

  return (
    <li
      data-testid="local-model-item"
      data-model-id={model.id}
      data-on-device={model.onDevice}
      data-in-account={model.inAccount}
      className="flex flex-col gap-1.5 rounded-md border border-border px-2.5 py-2"
    >
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium" title={model.name}>
            {model.name}
          </p>
          <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
            <span>
              {formatModelSize(model.size)} · {new Date(model.date).toLocaleDateString()}
            </span>
            {model.onDevice && (
              <Badge variant="outline" data-testid="local-model-badge-device">
                This device
              </Badge>
            )}
            {cloudOn && model.inAccount && (
              <Badge variant="outline" data-testid="local-model-badge-account">
                My account
              </Badge>
            )}
          </p>
        </div>
        <Badge variant="secondary" className="uppercase">
          {model.format}
        </Badge>
        {!model.onDevice && (
          <Button
            variant="ghost"
            size="icon-sm"
            data-testid="local-model-download"
            aria-label={`Download ${model.name} to this device`}
            title="Download to this device"
            disabled={busy}
            onClick={onDownload}
          >
            <CloudDownload />
          </Button>
        )}
        {cloudOn && model.onDevice && !model.inAccount && (
          <Button
            variant="ghost"
            size="icon-sm"
            data-testid="local-model-keep"
            aria-label={`Keep ${model.name} in my account`}
            title="Keep in my account"
            disabled={busy || upload?.state === "uploading"}
            onClick={onKeep}
          >
            <CloudUpload />
          </Button>
        )}
        {cloudOn && model.inAccount && (
          <Button
            variant="ghost"
            size="icon-sm"
            data-testid="local-model-delete-account"
            aria-label={`Delete ${model.name} from my account`}
            title="Delete from my account"
            disabled={busy}
            onClick={() => onConfirm("account")}
          >
            <CloudOff />
          </Button>
        )}
        {model.onDevice && (
          <Button
            variant="ghost"
            size="icon-sm"
            data-testid="local-model-remove"
            aria-label={`Remove ${model.name} from this device`}
            title="Remove from this device"
            disabled={busy}
            onClick={() => onConfirm("device")}
          >
            <Trash2 />
          </Button>
        )}
        {model.staticOnly ? (
          <Button
            size="sm"
            data-testid="local-model-add-static"
            aria-label={`Add ${model.name} as a static model`}
            title="Add as a static model"
            disabled={busy}
            onClick={onAddStatic}
          >
            {working && confirm === null ? (
              <Loader2 aria-hidden className="animate-spin" />
            ) : (
              <Shapes />
            )}
            Add
          </Button>
        ) : (
          <>
            <Button
              variant="ghost"
              size="icon-sm"
              data-testid="local-model-add-static"
              aria-label={`Add ${model.name} as a static model`}
              title="Add as a static model"
              disabled={busy}
              onClick={onAddStatic}
            >
              <Shapes />
            </Button>
            <Button size="sm" data-testid="local-model-use" disabled={busy} onClick={onUse}>
              {working && confirm === null ? (
                <Loader2 aria-hidden className="animate-spin" />
              ) : null}
              Use
            </Button>
          </>
        )}
      </div>
      {transfer && (
        <p data-testid="local-model-status" role="status" className="text-xs text-muted-foreground">
          {transfer}
        </p>
      )}
      {upload?.state === "failed" && (
        <p data-testid="local-model-status" role="alert" className="text-xs text-destructive">
          {upload.message}
        </p>
      )}
      {confirm && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="min-w-0 flex-1">
            {confirm === "device"
              ? model.inAccount && cloudOn
                ? "Remove it from this device? The copy in your account stays."
                : `Remove it from this device? ${sentence(missingLook(model))}.`
              : model.onDevice
                ? `Delete the copy in your account? It stays on this device; on other devices ${missingLook(model)}.`
                : `Delete it from your account? On other devices ${missingLook(model)}.`}
          </span>
          <Button
            variant="ghost"
            size="sm"
            data-testid="local-model-confirm-cancel"
            disabled={busy}
            onClick={() => onConfirm(null)}
          >
            Cancel
          </Button>
          {confirm === "device" ? (
            <Button
              variant="destructive"
              size="sm"
              data-testid="local-model-remove-confirm"
              disabled={busy}
              onClick={onRemove}
            >
              Remove
            </Button>
          ) : (
            <Button
              variant="destructive"
              size="sm"
              data-testid="local-model-delete-account-confirm"
              disabled={busy}
              onClick={onDelete}
            >
              Delete
            </Button>
          )}
        </div>
      )}
    </li>
  );
}
