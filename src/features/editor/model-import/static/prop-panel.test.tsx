import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { EditorStoreProvider } from "../../store/context";
import { type EditorStore, createEditorStore } from "../../store/editor-store";
import { setModelStatus } from "../model-status";
import { modelImportUi } from "../ui-state";
import { PropPanel } from "./prop-panel";
import { staticStatusKey } from "./static-assets";

beforeAll(() => {
  // The Radix slider measures its thumb; jsdom has no ResizeObserver.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});

// A file id per test: load statuses are module-wide.
let files = 0;
let ref: { source: "local"; id: string; name: string; format: "glb" };
let store: EditorStore;
let propId: string;

beforeEach(() => {
  ref = {
    source: "local",
    id: (++files).toString(16).padStart(64, "0"),
    name: "statue.glb",
    format: "glb",
  };
  store = createEditorStore();
  const id = store.getState().addProp({ model: ref, size: [0.6, 1.8, 0.5], scale: 1 });
  if (!id) throw new Error("addProp refused");
  propId = id;
});

afterEach(() => {
  act(() => modelImportUi.getState().closeImport());
});

const renderPanel = () =>
  render(
    <EditorStoreProvider value={store}>
      <PropPanel propId={propId} />
    </EditorStoreProvider>,
  );
const prop = () => store.getState().scene.props.find((p) => p.id === propId);

async function enter(testId: string, value: string) {
  const user = userEvent.setup();
  const input = screen.getByTestId(testId);
  await user.clear(input);
  await user.type(input, `${value}{Enter}`);
}

describe("static model properties (ADR-074)", () => {
  it("sizes it by its height, places it and turns it", async () => {
    const user = userEvent.setup();
    renderPanel();
    expect(screen.getByRole("textbox", { name: "Height (m)" })).toHaveValue("1.8");
    expect(screen.getByRole("slider", { name: "Height · 1.80 m" })).toHaveAttribute(
      "aria-valuetext",
      "1.80 m",
    );

    await enter("prop-size-input", "0.9");
    expect(prop()?.transform.scale).toBeCloseTo(0.5, 6);
    expect(screen.getByTestId("prop-size-input")).toHaveValue("0.9");

    await enter("prop-rotation-y-input", "90");
    await enter("prop-rotation-x-input", "-30");
    expect(prop()?.transform.rotation).toEqual([-30, 90, 0]);

    await enter("prop-position-y", "0.4");
    expect(prop()?.transform.position[1]).toBeCloseTo(0.4, 6);
    // The file isn't loaded here, so it drops by its bounding box: tilted 30°, one bottom edge
    // dips by sin 30° × half its depth (0.25 m), at half scale.
    await user.click(screen.getByTestId("prop-drop-to-floor"));
    expect(prop()?.transform.position[1]).toBeCloseTo(0.5 * 0.25 * Math.sin(Math.PI / 6), 6);
  });

  it("names a flat model's size by its largest side", () => {
    store.getState().setPropModel(propId, { ...ref, id: "cd".repeat(32) }, [2, 0.01, 1]);
    renderPanel();
    expect(screen.getByRole("textbox", { name: "Size (m)" })).toBeInTheDocument();
  });

  it("hides, locks, duplicates and deletes it", async () => {
    const user = userEvent.setup();
    renderPanel();
    await user.click(screen.getByTestId("prop-visibility"));
    expect(prop()?.visible).toBe(false);
    expect(screen.getByTestId("prop-visibility")).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByTestId("prop-lock"));
    expect(prop()?.locked).toBe(true);
    expect(
      screen.getByText("This model is locked — unlock it to move, turn or resize it."),
    ).toBeInTheDocument();
    for (const id of [
      "prop-size-input",
      "prop-rotation-y-input",
      "prop-position-x",
      "prop-drop-to-floor",
      "prop-delete",
      "prop-model-replace",
    ]) {
      expect(screen.getByTestId(id)).toBeDisabled();
    }
    await user.click(screen.getByTestId("prop-lock"));
    expect(prop()?.locked).toBe(false);

    await user.click(screen.getByTestId("prop-duplicate"));
    expect(store.getState().scene.props).toHaveLength(2);
    await user.click(screen.getByTestId("prop-delete"));
    expect(prop()).toBeUndefined();
  });

  it("tells when the file isn't on this device and offers to import it again", async () => {
    const user = userEvent.setup();
    renderPanel();
    act(() => setModelStatus(staticStatusKey(ref.id), { state: "missing" }));
    expect(screen.getByTestId("prop-model-missing")).toHaveTextContent(
      "This model's file isn't on this device, so a box shows where it stands (its place and size are kept).",
    );
    expect(screen.queryByTestId("prop-model-replace")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("prop-model-reimport"));
    expect(modelImportUi.getState().importTarget).toEqual({ kind: "static", propId });

    act(() =>
      setModelStatus(staticStatusKey(ref.id), {
        state: "error",
        message: "The model could not be loaded.",
      }),
    );
    expect(screen.getByTestId("prop-model-error")).toHaveTextContent(
      "The model could not be loaded.",
    );
    expect(screen.getByTestId("prop-model-replace")).toBeEnabled();
  });
});
