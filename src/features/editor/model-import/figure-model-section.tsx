"use client";

import { useSyncExternalStore } from "react";
import { Box, CloudDownload, CloudUpload, FolderOpen, RotateCcw, Upload, X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  figureBaseHeight,
  figureHeight,
  getImportedFigureModelsVersion,
  subscribeImportedFigureModels,
} from "@/lib/model-import/figure-model";
import { SCENE_BOUNDS } from "@/lib/scene";
import { useEditor, useEditorStore } from "../store/context";
import { NumberField, SectionTitle } from "../components/fields";
import { LabeledSlider } from "../components/labeled-slider";
import { applyModelToFigure } from "./apply-model";
import { isCloudEnabled, keepModelInAccount, useCloudLibrary } from "./cloud-state";
import { useModelStatus } from "./model-status";
import { cancelModelDownload, ensureModelLoaded } from "./pipeline";
import { TransferProgress } from "./transfer-progress";
import { modelImportUi } from "./ui-state";

const percent = (value: number | null | undefined) =>
  typeof value === "number" ? `${Math.round(value * 100)}%` : "";

/** Figure panel section: which body the figure shows (mannequin or an imported model). */
export function FigureModelSection({
  mannequinId,
  editable,
}: {
  mannequinId: string;
  editable: boolean;
}) {
  const store = useEditorStore();
  const model = useEditor((s) => s.scene.mannequins.find((m) => m.id === mannequinId)?.model);
  const status = useModelStatus(model?.id);
  const cloudOn = useCloudLibrary(isCloudEnabled);
  const inAccount =
    useCloudLibrary((s) => (model ? s.models[model.id] !== undefined : false)) && cloudOn;
  const upload = useCloudLibrary((s) => (model ? s.uploads[model.id] : undefined));
  const ui = modelImportUi.getState();

  return (
    <section
      data-testid="figure-model-section"
      aria-label="Body model"
      className="flex flex-col gap-2"
    >
      <SectionTitle>Body model</SectionTitle>
      {model ? (
        <>
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <Box aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <span data-testid="figure-model-name" className="min-w-0 truncate" title={model.name}>
              {model.name}
            </span>
            <Badge variant="secondary" className="shrink-0 uppercase">
              {model.format}
            </Badge>
          </div>
          {status?.state === "loading" && (
            <p role="status" className="text-[11px] text-muted-foreground">
              Loading the model on this device…
            </p>
          )}
          {status?.state === "downloading" && (
            <div
              data-testid="figure-model-downloading"
              className="flex flex-col gap-1.5 text-[11px] text-muted-foreground"
            >
              <p className="flex justify-between gap-2">
                <span role="status">Downloading the model from your account…</span>
                <span aria-hidden>{percent(status.progress)}</span>
              </p>
              <TransferProgress
                value={status.progress ?? null}
                label="Download from your account"
                testId="figure-model-download-progress"
              />
              <Button
                variant="ghost"
                size="xs"
                className="self-start"
                data-testid="figure-model-download-cancel"
                onClick={() => cancelModelDownload(model.id)}
              >
                <X /> Cancel
              </Button>
            </div>
          )}
          {status?.state === "missing" &&
            (status.inAccount ? (
              <div
                data-testid="figure-model-missing"
                data-in-account="true"
                role="status"
                className="flex flex-col gap-1.5 rounded-md border border-border bg-muted/40 px-2.5 py-2 text-[11px]"
              >
                <span>
                  This model is in your account but not on this device yet, so the mannequin is
                  shown for now.
                </span>
                <Button
                  variant="outline"
                  size="xs"
                  className="self-start"
                  data-testid="figure-model-download"
                  onClick={() => void ensureModelLoaded(model.id)}
                >
                  <CloudDownload /> Download
                </Button>
              </div>
            ) : (
              <div
                data-testid="figure-model-missing"
                role="alert"
                className="flex flex-col gap-1.5 rounded-md border border-amber-400/30 bg-amber-400/10 px-2.5 py-2 text-[11px] text-amber-100"
              >
                <span>
                  {cloudOn
                    ? "This model's file isn't on this device or in your account, so the mannequin is shown instead (the pose is kept)."
                    : "This model's file isn't on this device, so the mannequin is shown instead (the pose is kept)."}
                </span>
                <Button
                  variant="outline"
                  size="xs"
                  className="self-start"
                  data-testid="figure-model-reimport"
                  disabled={!editable}
                  onClick={() => ui.openImport({ kind: "figure", mannequinId })}
                >
                  <Upload /> Re-import the file…
                </Button>
              </div>
            ))}
          {status?.state === "error" && (
            <div role="alert" className="flex flex-col gap-1.5 text-[11px] text-destructive">
              <span data-testid="figure-model-error">
                {status.message ?? "The model could not be loaded."}
              </span>
              {status.retry && (
                <Button
                  variant="outline"
                  size="xs"
                  className="self-start"
                  data-testid="figure-model-download-retry"
                  onClick={() => void ensureModelLoaded(model.id)}
                >
                  <CloudDownload /> Try again
                </Button>
              )}
            </div>
          )}
          {upload?.state === "uploading" && (
            <div
              data-testid="figure-model-uploading"
              className="flex flex-col gap-1.5 text-[11px] text-muted-foreground"
            >
              <p className="flex justify-between gap-2">
                <span role="status">Uploading a private copy to your account…</span>
                <span aria-hidden>{percent(upload.progress)}</span>
              </p>
              <TransferProgress
                value={upload.progress}
                label="Upload to your account"
                testId="figure-model-upload-progress"
              />
            </div>
          )}
          {upload?.state === "failed" && (
            <div
              data-testid="figure-model-upload-failed"
              role="alert"
              className="flex flex-col gap-1.5 text-[11px] text-destructive"
            >
              <span>{upload.message}</span>
              <Button
                variant="outline"
                size="xs"
                className="self-start"
                data-testid="figure-model-upload-retry"
                onClick={() => void keepModelInAccount(model.id)}
              >
                <CloudUpload /> Retry upload
              </Button>
            </div>
          )}
          {status?.state === "ready" && cloudOn && !inAccount && !upload && (
            <div className="flex flex-col gap-1">
              <Button
                variant="outline"
                size="sm"
                className="self-start"
                data-testid="figure-model-keep"
                onClick={() => void keepModelInAccount(model.id)}
              >
                <CloudUpload /> Keep in my account
              </Button>
              <p className="text-[11px] text-muted-foreground">
                A private copy opens this model on your other devices.
              </p>
            </div>
          )}
          {status?.state === "ready" && inAccount && (
            <p data-testid="figure-model-in-account" className="text-[11px] text-muted-foreground">
              A private copy is in your account, so this model opens on your other devices.
            </p>
          )}
          <FigureModelHeight mannequinId={mannequinId} editable={editable} />
          <div className="flex flex-wrap gap-1.5">
            <Button
              variant="outline"
              size="sm"
              data-testid="figure-model-replace"
              disabled={!editable}
              onClick={() => ui.openImport({ kind: "figure", mannequinId })}
            >
              <Upload /> Replace…
            </Button>
            <Button
              variant="ghost"
              size="sm"
              data-testid="figure-model-use-mannequin"
              disabled={!editable}
              onClick={() => applyModelToFigure(store, mannequinId, null)}
            >
              <RotateCcw /> Use mannequin
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">
            Your model keeps its own materials and proportions. Poses, presets, IK and lights work
            as usual.
          </p>
        </>
      ) : (
        <>
          <p className="text-[11px] text-muted-foreground">
            Artikin mannequin. You can show your own VRM or GLB model instead.
          </p>
          <div className="flex flex-wrap gap-1.5">
            <Button
              variant="outline"
              size="sm"
              data-testid="figure-model-import"
              disabled={!editable}
              onClick={() => ui.openImport({ kind: "figure", mannequinId })}
            >
              <Upload /> Use your own model…
            </Button>
            <Button
              variant="ghost"
              size="sm"
              data-testid="local-models-open"
              disabled={!editable}
              onClick={() => ui.openLibrary(mannequinId)}
            >
              <FolderOpen /> Saved models
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

/**
 * Height the figure shows its imported model at (ADR-075): one uniform factor, so the proportions,
 * the pose and the joints all scale together. Logarithmic, so 30 cm and 60 m are both easy to reach.
 */
function FigureModelHeight({ mannequinId, editable }: { mannequinId: string; editable: boolean }) {
  const store = useEditorStore();
  const figure = useEditor((s) => s.scene.mannequins.find((m) => m.id === mannequinId));
  // The file's own height replaces the mannequin's once the model is loaded on this device.
  useSyncExternalStore(
    subscribeImportedFigureModels,
    getImportedFigureModelsVersion,
    getImportedFigureModelsVersion,
  );
  if (!figure?.model) return null;
  const s = () => store.getState();
  const height = figureHeight(figure);
  const { min, max } = SCENE_BOUNDS.figureModelHeight;
  const resize = (meters: number | null) => s().setFigureModelHeight(mannequinId, meters);
  const resized = figure.modelHeight !== undefined;

  return (
    <div data-testid="figure-model-height" className="flex flex-col gap-2">
      <LabeledSlider
        label={`Height · ${height.toFixed(2)} m`}
        value={Math.log(height)}
        min={Math.log(min)}
        max={Math.log(max)}
        step={0.001}
        format={(v) => `${Math.exp(v).toFixed(2)} m`}
        withInput={false}
        disabled={!editable}
        onChange={(v) => resize(Math.exp(v))}
        onGestureStart={() => s().beginGesture()}
        onGestureEnd={() => s().endGesture()}
        sliderTestId="figure-model-height-slider"
      />
      <div className="flex items-end gap-1.5">
        <NumberField
          label="Height"
          suffix="m"
          digits={2}
          value={height}
          testId="figure-model-height-input"
          disabled={!editable}
          onCommit={resize}
        />
        <Button
          variant="ghost"
          size="sm"
          data-testid="figure-model-height-reset"
          disabled={!editable || !resized}
          title={`The file's own height: ${figureBaseHeight(figure).toFixed(2)} m`}
          onClick={() => resize(null)}
        >
          <RotateCcw /> Reset to file height
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Resizes the whole model evenly: its proportions and pose stay the same.
      </p>
    </div>
  );
}
