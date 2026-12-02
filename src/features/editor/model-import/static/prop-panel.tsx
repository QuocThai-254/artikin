"use client";

/** Properties of a selected static model (ADR-074): file, size, placement, rotation, actions. */

import {
  ArrowDownToLine,
  CloudDownload,
  CloudUpload,
  Copy,
  Eye,
  EyeOff,
  Lock,
  LockOpen,
  Shapes,
  Trash2,
  Upload,
  X,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PROP_NAME_MAX_LENGTH } from "@/lib/config";
import {
  propReferenceAxis,
  propReferenceSize,
  referenceSizeRange,
  scaleForReferenceSize,
} from "@/lib/model-import/static-model";
import type { Vec3 } from "@/lib/scene";
import { NumberField, SectionTitle, TextField } from "../../components/fields";
import { LabeledSlider } from "../../components/labeled-slider";
import { useEditor, useEditorStore } from "../../store/context";
import { canEditProp } from "../../store/guards";
import { isCloudEnabled, keepModelInAccount, useCloudLibrary } from "../cloud-state";
import { useModelStatus } from "../model-status";
import { cancelStaticModelDownload, ensureStaticModelLoaded } from "../pipeline";
import { TransferProgress } from "../transfer-progress";
import { modelImportUi } from "../ui-state";
import { lowestPointOf } from "./lowest-point";
import { getStaticModelAsset, staticStatusKey } from "./static-assets";

const percent = (value: number | null | undefined) =>
  typeof value === "number" ? `${Math.round(value * 100)}%` : "";

const ROTATIONS = [
  { index: 1, label: "Turn", testId: "prop-rotation-y" },
  { index: 0, label: "Tilt", testId: "prop-rotation-x" },
  { index: 2, label: "Roll", testId: "prop-rotation-z" },
] as const;

export function PropPanel({ propId }: { propId: string }) {
  const store = useEditorStore();
  const prop = useEditor((s) => s.scene.props.find((p) => p.id === propId));
  const editable = useEditor((s) => canEditProp(s.scene, propId));
  const poseLocked = useEditor((s) => s.scene.lock.pose);
  if (!prop) return null;
  const s = () => store.getState();
  const { size } = prop;
  const { position, rotation, scale } = prop.transform;
  const sizeLabel = propReferenceAxis(size) === 1 ? "Height" : "Size";
  const reference = propReferenceSize(size, scale);
  const range = referenceSizeRange(size);
  const resize = (meters: number) =>
    s().setPropTransform(propId, { scale: scaleForReferenceSize(size, meters) });

  return (
    <section data-testid="prop-panel" aria-label="Static model" className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <TextField
          label="Name"
          value={prop.name}
          testId="prop-name-input"
          maxLength={PROP_NAME_MAX_LENGTH}
          onCommit={(v) => s().renameProp(propId, v)}
        />
        {!editable && (
          <p className="text-[11px] text-amber-300">
            {poseLocked
              ? "Pose locked — unlock to move, turn or resize it."
              : "This model is locked — unlock it to move, turn or resize it."}
          </p>
        )}
      </div>

      <PropFileSection propId={propId} editable={editable} />

      <div className="flex flex-col gap-2">
        <SectionTitle>Size</SectionTitle>
        {/* Logarithmic, so centimeters and tens of meters are both easy to reach. */}
        <LabeledSlider
          label={`${sizeLabel} · ${reference.toFixed(2)} m`}
          value={Math.log(reference)}
          min={Math.log(range.min)}
          max={Math.log(range.max)}
          step={0.001}
          format={(v) => `${Math.exp(v).toFixed(2)} m`}
          withInput={false}
          disabled={!editable}
          onChange={(v) => resize(Math.exp(v))}
          onGestureStart={() => s().beginGesture()}
          onGestureEnd={() => s().endGesture()}
          sliderTestId="prop-size-slider"
        />
        <NumberField
          label={sizeLabel}
          suffix="m"
          digits={2}
          value={reference}
          testId="prop-size-input"
          disabled={!editable}
          onCommit={resize}
        />
      </div>

      <div className="flex flex-col gap-2">
        <SectionTitle>Placement</SectionTitle>
        <div className="grid grid-cols-3 gap-1.5">
          {(["x", "y", "z"] as const).map((axis, i) => (
            <NumberField
              key={axis}
              label={axis.toUpperCase()}
              suffix="m"
              value={position[i]}
              testId={`prop-position-${axis}`}
              disabled={!editable}
              onCommit={(v) => {
                const next = [...position] as Vec3;
                next[i] = v;
                s().setPropTransform(propId, { position: next });
              }}
            />
          ))}
        </div>
        <Button
          variant="outline"
          size="sm"
          data-testid="prop-drop-to-floor"
          disabled={!editable}
          onClick={() => {
            // Exact on the loaded file; on the bounding box while the file isn't here.
            const asset = getStaticModelAsset(prop.model.id);
            s().dropPropToFloor(
              propId,
              asset ? lowestPointOf(asset.template, scale, rotation) : undefined,
            );
          }}
        >
          <ArrowDownToLine /> Drop to floor
        </Button>
      </div>

      <div className="flex flex-col gap-3">
        <SectionTitle>Rotation</SectionTitle>
        {ROTATIONS.map(({ index, label, testId }) => (
          <LabeledSlider
            key={testId}
            label={label}
            value={rotation[index]}
            min={-180}
            max={180}
            step={1}
            unit="°"
            disabled={!editable}
            onChange={(v) => {
              const next = [...rotation] as Vec3;
              next[index] = v;
              s().setPropTransform(propId, { rotation: next });
            }}
            onGestureStart={() => s().beginGesture()}
            onGestureEnd={() => s().endGesture()}
            sliderTestId={testId}
            inputTestId={`${testId}-input`}
          />
        ))}
      </div>

      <div className="flex flex-wrap gap-1.5">
        <Button
          variant="outline"
          size="sm"
          data-testid="prop-visibility"
          aria-pressed={!prop.visible}
          onClick={() => s().setPropVisible(propId, !prop.visible)}
        >
          {prop.visible ? <EyeOff /> : <Eye />} {prop.visible ? "Hide" : "Show"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          data-testid="prop-lock"
          aria-pressed={prop.locked}
          onClick={() => s().setPropLocked(propId, !prop.locked)}
        >
          {prop.locked ? <LockOpen /> : <Lock />} {prop.locked ? "Unlock" : "Lock"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          data-testid="prop-duplicate"
          disabled={poseLocked}
          onClick={() => s().duplicateProp(propId)}
        >
          <Copy /> Duplicate
        </Button>
        <Button
          variant="ghost"
          size="sm"
          data-testid="prop-delete"
          disabled={!editable}
          onClick={() => s().removeProp(propId)}
        >
          <Trash2 /> Delete
        </Button>
      </div>
    </section>
  );
}

/** The static model's file: where it is (this device, the account), its transfers, replacing it. */
function PropFileSection({ propId, editable }: { propId: string; editable: boolean }) {
  const model = useEditor((s) => s.scene.props.find((p) => p.id === propId)?.model);
  const status = useModelStatus(model ? staticStatusKey(model.id) : undefined);
  const cloudOn = useCloudLibrary(isCloudEnabled);
  const inAccount =
    useCloudLibrary((s) => (model ? s.models[model.id] !== undefined : false)) && cloudOn;
  const upload = useCloudLibrary((s) => (model ? s.uploads[model.id] : undefined));
  if (!model) return null;
  const ui = modelImportUi.getState();

  return (
    <section
      data-testid="prop-model-section"
      aria-label="Model file"
      className="flex flex-col gap-2"
    >
      <SectionTitle>Model file</SectionTitle>
      <div className="flex min-w-0 items-center gap-2 text-sm">
        <Shapes aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span data-testid="prop-model-name" className="min-w-0 truncate" title={model.name}>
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
          data-testid="prop-model-downloading"
          className="flex flex-col gap-1.5 text-[11px] text-muted-foreground"
        >
          <p className="flex justify-between gap-2">
            <span role="status">Downloading the model from your account…</span>
            <span aria-hidden>{percent(status.progress)}</span>
          </p>
          <TransferProgress
            value={status.progress ?? null}
            label="Download from your account"
            testId="prop-model-download-progress"
          />
          <Button
            variant="ghost"
            size="xs"
            className="self-start"
            data-testid="prop-model-download-cancel"
            onClick={() => cancelStaticModelDownload(model.id)}
          >
            <X /> Cancel
          </Button>
        </div>
      )}
      {status?.state === "missing" &&
        (status.inAccount ? (
          <div
            data-testid="prop-model-missing"
            data-in-account="true"
            role="status"
            className="flex flex-col gap-1.5 rounded-md border border-border bg-muted/40 px-2.5 py-2 text-[11px]"
          >
            <span>
              This model is in your account but not on this device yet, so a box shows where it
              stands.
            </span>
            <Button
              variant="outline"
              size="xs"
              className="self-start"
              data-testid="prop-model-download"
              onClick={() => void ensureStaticModelLoaded(model.id)}
            >
              <CloudDownload /> Download
            </Button>
          </div>
        ) : (
          <div
            data-testid="prop-model-missing"
            role="alert"
            className="flex flex-col gap-1.5 rounded-md border border-amber-400/30 bg-amber-400/10 px-2.5 py-2 text-[11px] text-amber-100"
          >
            <span>
              {cloudOn
                ? "This model's file isn't on this device or in your account, so a box shows where it stands (its place and size are kept)."
                : "This model's file isn't on this device, so a box shows where it stands (its place and size are kept)."}
            </span>
            <Button
              variant="outline"
              size="xs"
              className="self-start"
              data-testid="prop-model-reimport"
              disabled={!editable}
              onClick={() => ui.openImport({ kind: "static", propId })}
            >
              <Upload /> Re-import the file…
            </Button>
          </div>
        ))}
      {status?.state === "error" && (
        <div role="alert" className="flex flex-col gap-1.5 text-[11px] text-destructive">
          <span data-testid="prop-model-error">
            {status.message ?? "The model could not be loaded."}
          </span>
          {status.retry && (
            <Button
              variant="outline"
              size="xs"
              className="self-start"
              data-testid="prop-model-download-retry"
              onClick={() => void ensureStaticModelLoaded(model.id)}
            >
              <CloudDownload /> Try again
            </Button>
          )}
        </div>
      )}
      {upload?.state === "uploading" && (
        <div
          data-testid="prop-model-uploading"
          className="flex flex-col gap-1.5 text-[11px] text-muted-foreground"
        >
          <p className="flex justify-between gap-2">
            <span role="status">Uploading a private copy to your account…</span>
            <span aria-hidden>{percent(upload.progress)}</span>
          </p>
          <TransferProgress
            value={upload.progress}
            label="Upload to your account"
            testId="prop-model-upload-progress"
          />
        </div>
      )}
      {upload?.state === "failed" && (
        <div
          data-testid="prop-model-upload-failed"
          role="alert"
          className="flex flex-col gap-1.5 text-[11px] text-destructive"
        >
          <span>{upload.message}</span>
          <Button
            variant="outline"
            size="xs"
            className="self-start"
            data-testid="prop-model-upload-retry"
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
            data-testid="prop-model-keep"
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
        <p data-testid="prop-model-in-account" className="text-[11px] text-muted-foreground">
          A private copy is in your account, so this model opens on your other devices.
        </p>
      )}
      {!(status?.state === "missing" && !status.inAccount) && (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          data-testid="prop-model-replace"
          disabled={!editable}
          onClick={() => ui.openImport({ kind: "static", propId })}
        >
          <Upload /> Replace…
        </Button>
      )}
      <p className="text-[11px] text-muted-foreground">
        A static model keeps the pose it has in the file. You can place, turn and scale it, light it
        and lock it, but not pose it.
      </p>
    </section>
  );
}
