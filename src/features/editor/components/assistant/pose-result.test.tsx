import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { getFigureModel } from "@/lib/mannequin/figure-model";
import { POSE_T_POSE } from "@/lib/mannequin/presets/pose";
import { synthesizeDetection } from "@/lib/pose-estimation";

import { EditorStoreProvider } from "../../store/context";
import { createEditorStore } from "../../store/editor-store";
import type { AssistantMessage } from "./assistant-store";
import { PoseResult } from "./pose-result";

// A realistic detection of a T-pose seen from the front (S2's synthetic detector).
const IMAGE = { width: 768, height: 1024 };
const { detection } = synthesizeDetection(getFigureModel("classic-wooden", {}).layout, POSE_T_POSE.pose, [0, 0, 0], { azimuth: 0, elevation: 0 }, { image: IMAGE });
const MESSAGE: AssistantMessage = {
  id: "m1",
  role: "assistant",
  text: "Standing in a T-pose.",
  route: "pose",
  pose: detection,
  photo: { dataUrl: "data:image/jpeg;base64,AAAA", ...IMAGE },
};

function setup() {
  const store = createEditorStore();
  const user = userEvent.setup();
  render(
    <EditorStoreProvider value={store}>
      <PoseResult message={MESSAGE} />
    </EditorStoreProvider>,
  );
  const figure = () => store.getState().scene.mannequins[0];
  const history = () => store.temporal.getState().pastStates.length;
  return { store, user, figure, history };
}

beforeAll(() => {
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

describe("PoseResult", () => {
  it("shows the photo with the detected skeleton and the fitted joints", () => {
    setup();
    const overlay = screen.getByTestId("assistant-pose-overlay");
    expect(overlay.querySelector("img")).toHaveAttribute("alt", "Your photo");
    expect(overlay.querySelectorAll("line").length).toBeGreaterThan(10);
    expect(overlay.querySelectorAll("circle[data-fitted]").length).toBeGreaterThan(8);
    expect(screen.getByTestId("assistant-fit-confidence")).toHaveTextContent(/Fit \d+%/);
  });

  it("applies the pose to the figure as one undo step, keeping its place", async () => {
    const { store, user, figure, history } = setup();
    const before = figure();
    const steps = history();
    await user.click(screen.getByTestId("assistant-apply"));
    const after = figure();
    expect(history()).toBe(steps + 1);
    expect(after?.transform.position[0]).toBeCloseTo(before?.transform.position[0] ?? 0, 5);
    expect(after?.transform.rotation[1]).toBeCloseTo(before?.transform.rotation[1] ?? 0, 5);
    // Arms out to the sides: the upper arms are raised far from the relaxed stand.
    const raised = (angles: readonly number[] | undefined) => Math.abs(angles?.[2] ?? 0) + Math.abs(angles?.[0] ?? 0);
    expect(raised(after?.pose.leftUpperArm)).toBeGreaterThan(raised(before?.pose.leftUpperArm) + 30);
    act(() => store.getState().undo());
    expect(figure()?.pose).toEqual(before?.pose);
  });

  it("adds a new figure in the pose in one step and can match the photo's camera", async () => {
    const { store, user, history } = setup();
    const viewFigureFrom = vi.spyOn(store.getState(), "viewFigureFrom");
    const steps = history();
    await user.click(screen.getByTestId("assistant-match-camera"));
    await user.click(screen.getByTestId("assistant-add-figure"));
    const figures = store.getState().scene.mannequins;
    expect(figures).toHaveLength(2);
    expect(figures[1]?.name).toBe("Pose from photo");
    expect(history()).toBe(steps + 1);
    expect(viewFigureFrom).toHaveBeenCalledWith(figures[1]?.id, expect.any(Array), true);
  });

  it("respects the pose and view locks", () => {
    const { store } = setup();
    act(() => store.getState().setLock({ pose: true, view: true }));
    expect(screen.getByTestId("assistant-apply")).toBeDisabled();
    expect(screen.getByTestId("assistant-pose-locked")).toHaveTextContent("pose is locked");
    expect(screen.getByTestId("assistant-add-figure")).toBeEnabled();
    expect(screen.getByTestId("assistant-match-camera")).toBeDisabled();
    expect(screen.getByText(/view locked/)).toBeInTheDocument();
  });
});
