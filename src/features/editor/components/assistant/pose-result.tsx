"use client";

import { Lock, TriangleAlert, UserPlus } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { MAX_MANNEQUINS_PER_SCENE } from "@/lib/config";

import { useEditor, useEditorStore } from "../../store/context";
import { canEditPose, canMoveCamera } from "../../store/guards";
import { addFigureFromFit, applyFittedPose, fitDetectedPose } from "./apply-detected-pose";
import { useAssistantTargetFigure } from "./assistant-figure";
import type { AssistantMessage } from "./assistant-store";
import { MAIN_KEYPOINTS, PoseOverlay, keypointLabel } from "./pose-overlay";

/**
 * A pose read from a photo (PROJECT F16): the photo with the detected skeleton and the fitted
 * figure's joints, notes about missing joints and the fit, and the actions — apply it to the
 * selected (else first) figure or add a new figure, each one undo step with an Undo toast, and
 * optionally match the photo's camera angle. The pose and view locks are respected.
 */
export function PoseResult({ message }: { message: AssistantMessage }) {
  const store = useEditorStore();
  const figure = useAssistantTargetFigure();
  const figureCount = useEditor((s) => s.scene.mannequins.length);
  const poseEditable = useEditor((s) => (figure ? canEditPose(s.scene, figure.id) : false));
  const viewMovable = useEditor((s) => canMoveCamera(s.scene));
  const [matchCamera, setMatchCamera] = useState(false);
  const switchId = useId();
  const { pose, photo } = message;
  // Refit only when the figure's skeleton changes (body preset, proportions or imported model).
  const shapeKey = figure ? JSON.stringify([figure.presetId, figure.proportions, figure.model?.id ?? null]) : "photo-figure";
  const fit = useMemo(() => (pose ? fitDetectedPose(pose, figure) : null), [pose, shapeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!pose || !photo || !fit) return null;

  const missing = fit.missing.filter((name) => MAIN_KEYPOINTS.includes(name));
  const full = figureCount >= MAX_MANNEQUINS_PER_SCENE;
  const undo = { label: "Undo", onClick: () => store.getState().undo() };
  const camera = matchCamera && viewMovable;

  const apply = () => {
    if (!figure) return;
    if (applyFittedPose(store, figure.id, fit, { matchCamera: camera }) === "applied") {
      toast.success(`Pose applied to ${figure.name}`, { action: undo });
    }
  };

  const addFigure = () => {
    const id = addFigureFromFit(store, fitDetectedPose(pose, null), { matchCamera: camera });
    const added = id ? store.getState().scene.mannequins.find((m) => m.id === id) : null;
    if (added) toast.success(`Added ${added.name}`, { action: undo });
  };

  return (
    <div data-testid="assistant-pose-result" className="mt-2 flex flex-col gap-2.5">
      <PoseOverlay photo={photo} pose={pose} fitted={fit.projected} />
      {(missing.length > 0 || fit.warnings.length > 0) && (
        <ul data-testid="assistant-pose-notes" className="flex flex-col gap-1 text-xs text-amber-200/90">
          {missing.length > 0 && (
            <li className="flex gap-1.5">
              <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
              <span>
                Not found in the photo: {missing.map(keypointLabel).join(", ")}. {missing.length === 1 ? "That joint keeps" : "Those joints keep"} a
                neutral pose.
              </span>
            </li>
          )}
          {fit.warnings.map((warning) => (
            <li key={warning} className="flex gap-1.5">
              <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
              <span>{warning}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="sm" data-testid="assistant-apply" disabled={!figure || !poseEditable} onClick={apply}>
          {figure ? `Apply to ${figure.name}` : "Apply to a figure"}
        </Button>
        <Button size="sm" variant="outline" data-testid="assistant-add-figure" disabled={full} onClick={addFigure}>
          <UserPlus /> Add as new figure
        </Button>
        <span className="ml-auto text-[11px] text-muted-foreground tabular-nums" data-testid="assistant-fit-confidence">
          Fit {Math.round(fit.confidence * 100)}%
        </span>
      </div>
      <div className="flex items-center gap-2 text-xs">
        <Switch id={switchId} size="sm" checked={camera} disabled={!viewMovable} onCheckedChange={setMatchCamera} data-testid="assistant-match-camera" />
        <label htmlFor={switchId} className={viewMovable ? "text-foreground/90" : "text-muted-foreground"}>
          Match the photo&apos;s camera angle{viewMovable ? "" : " (view locked)"}
        </label>
      </div>
      {figure && !poseEditable && (
        <p data-testid="assistant-pose-locked" className="flex items-center gap-1.5 text-xs text-amber-300">
          <Lock className="size-3" aria-hidden="true" /> {figure.name}&apos;s pose is locked. Unlock it to apply, or add a new figure.
        </p>
      )}
      {full && <p className="text-xs text-muted-foreground">A scene can hold up to {MAX_MANNEQUINS_PER_SCENE} figures.</p>}
    </div>
  );
}
