import { act, render } from "@testing-library/react";
import { Profiler } from "react";
import { describe, expect, it } from "vitest";

import { EditorStoreProvider } from "../store/context";
import { createEditorStore } from "../store/editor-store";
import { Outliner } from "./outliner";

describe("Outliner", () => {
  it("does not re-render for pose or light edits, only for what its rows show", () => {
    const store = createEditorStore();
    const figure = store.getState().scene.mannequins[0].id;
    const light = store.getState().scene.lights[0].id;
    let renders = 0;
    render(
      <EditorStoreProvider value={store}>
        <Profiler id="outliner" onRender={() => void renders++}>
          <Outliner />
        </Profiler>
      </EditorStoreProvider>,
    );
    const initial = renders;
    act(() => {
      store.getState().setBoneAngles(figure, "rightLowerArm", [60, 0, 0]);
      store.getState().updateLight(light, { position: [0.5, 2, 1] });
    });
    expect(renders).toBe(initial);
    act(() => store.getState().renameMannequin(figure, "Hero"));
    expect(renders).toBeGreaterThan(initial);
  });

  it("lists static models in their own group, without re-rendering while one moves", () => {
    const store = createEditorStore();
    let renders = 0;
    const view = render(
      <EditorStoreProvider value={store}>
        <Profiler id="outliner" onRender={() => void renders++}>
          <Outliner />
        </Profiler>
      </EditorStoreProvider>,
    );
    expect(view.queryByTestId("outliner-props")).toBeNull();
    const model = {
      source: "local",
      id: "ab".repeat(32),
      name: "statue.glb",
      format: "glb",
    } as const;
    let id: string | null = null;
    act(() => {
      id = store.getState().addProp({ model, size: [0.6, 1.8, 0.5], scale: 1 });
    });
    expect(view.getByTestId("outliner-props").textContent).toContain("Models 1/8");
    expect(view.getByTestId("outliner-props").textContent).toContain("statue");
    const initial = renders;
    act(() =>
      store
        .getState()
        .setPropTransform(id ?? "", { position: [1, 0, 1], rotation: [0, 45, 0], scale: 2 }),
    );
    expect(renders).toBe(initial);
  });
});
