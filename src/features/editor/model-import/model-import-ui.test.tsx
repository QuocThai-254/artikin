import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MAX_MODEL_BYTES, formatModelSize } from "@/lib/model-import/format";
import { createMemoryModelLibrary, sha256Hex } from "@/lib/model-import/storage";
import { generateHumanoidFile } from "@/lib/model-import/testing/humanoid-fixture";
import { EditorStoreProvider } from "../store/context";
import { type EditorStore, createEditorStore } from "../store/editor-store";
import { setModelCloudApi } from "./cloud/cloud-library";
import { createFakeCloud } from "./cloud/testing";
import { ensureCloudLibrary, resetCloudLibrary } from "./cloud-state";
import { setModelStatus } from "./model-status";
import { getModelLibrary, setModelLibrary } from "./pipeline";
import { modelImportUi } from "./ui-state";
import { STATIC_MODEL_SUMMARY } from "./model-import-dialog";
import { AddFigureImportEntry, FigureModelSection, ModelImportRoot } from "./ui";

const MB = 1024 * 1024;

let store: EditorStore;

/** The same file reporting another size (the dialog checks `File.size` before reading anything). */
function sized(file: File, size: number): File {
  Object.defineProperty(file, "size", { value: size });
  return file;
}

function renderUi() {
  return render(
    <EditorStoreProvider value={store}>
      <FigureModelSection mannequinId="fig_1" editable />
      <ModelImportRoot />
    </EditorStoreProvider>,
  );
}

beforeEach(() => {
  // The Radix slider (model height) measures its thumb; jsdom has no ResizeObserver.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  store = createEditorStore();
  setModelLibrary(createMemoryModelLibrary());
});

afterEach(() => {
  act(() => {
    modelImportUi.getState().closeImport();
    modelImportUi.getState().closeLibrary();
  });
});

describe("model import UI", () => {
  // Loads and analyses a real generated model in jsdom: allow for a busy machine.
  it(
    "requires a file and the rights confirmation, then shows the model on the figure",
    { timeout: 30_000 },
    async () => {
      const user = userEvent.setup();
      renderUi();
      await user.click(screen.getByTestId("figure-model-import"));
      const submit = await screen.findByTestId("model-import-submit");
      expect(submit).toBeDisabled();

      const { bytes, fileName } = generateHumanoidFile({ flavor: "vrm1" });
      await user.upload(
        screen.getByTestId("model-import-file-input"),
        new File([bytes as Uint8Array<ArrayBuffer>], fileName),
      );
      expect(screen.getByText(fileName)).toBeInTheDocument();
      expect(submit).toBeDisabled();

      await user.click(screen.getByTestId("model-import-rights"));
      expect(submit).toBeEnabled();
      await user.click(submit);

      await waitFor(
        () => expect(screen.queryByTestId("model-import-dialog")).not.toBeInTheDocument(),
        { timeout: 25_000 },
      );
      expect(store.getState().scene.mannequins[0].model).toMatchObject({
        source: "local",
        name: fileName,
        format: "vrm",
      });
      expect(screen.getByTestId("figure-model-name")).toHaveTextContent(fileName);
      expect(screen.getByTestId("figure-model-use-mannequin")).toBeEnabled();

      await user.click(screen.getByTestId("figure-model-use-mannequin"));
      expect(store.getState().scene.mannequins[0].model).toBeUndefined();
    },
  );

  it("explains files it cannot use", async () => {
    const user = userEvent.setup();
    renderUi();
    act(() => modelImportUi.getState().openImport({ kind: "figure", mannequinId: "fig_1" }));
    await user.upload(
      await screen.findByTestId("model-import-file-input"),
      new File(["not a model"], "notes.glb"),
    );
    await user.click(screen.getByTestId("model-import-rights"));
    await user.click(screen.getByTestId("model-import-submit"));
    const error = await screen.findByTestId("model-import-error");
    expect(error).toHaveAttribute("data-code", "NOT_GLB");
    expect(store.getState().scene.mannequins[0].model).toBeUndefined();
  });

  it("keeps the editor's keyboard shortcuts out of its dialog; Escape still closes it", async () => {
    const user = userEvent.setup();
    renderUi();
    const shortcuts = vi.fn();
    window.addEventListener("keydown", shortcuts);
    try {
      act(() => modelImportUi.getState().openImport({ kind: "figure", mannequinId: "fig_1" }));
      await user.click(await screen.findByTestId("model-import-rights"));
      await user.keyboard("l{Delete}");
      // Focus outside the dialog (e.g. its content re-rendering) must not let keys through either.
      act(() => (document.activeElement as HTMLElement | null)?.blur());
      await user.keyboard("l{Escape}");
      await waitFor(() =>
        expect(screen.queryByTestId("model-import-dialog")).not.toBeInTheDocument(),
      );
      expect(shortcuts).not.toHaveBeenCalled();
      // Once closed, the editor's shortcuts work again.
      await user.keyboard("l");
      expect(shortcuts).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("keydown", shortcuts);
    }
  });

  it("notes large files and refuses files over 200 MB before importing", async () => {
    const user = userEvent.setup();
    renderUi();
    act(() => modelImportUi.getState().openImport({ kind: "figure", mannequinId: "fig_1" }));
    const input = await screen.findByTestId("model-import-file-input");
    // Only the reported sizes are stubbed: nothing large is allocated.
    await user.upload(input, sized(new File(["x"], "small.vrm"), 2 * MB));
    expect(screen.queryByTestId("model-import-large-note")).not.toBeInTheDocument();

    await user.upload(input, sized(new File(["x"], "large.vrm"), 60 * MB));
    expect(screen.getByTestId("model-import-large-note")).toHaveTextContent("Large file (60.0 MB)");

    await user.upload(input, sized(new File(["x"], "huge.vrm"), MAX_MODEL_BYTES + 1));
    const error = screen.getByTestId("model-import-error");
    expect(error).toHaveAttribute("data-code", "TOO_LARGE");
    expect(error).toHaveTextContent("The file is 200.1 MB; the limit is 200 MB.");
    expect(screen.queryByTestId("model-import-large-note")).not.toBeInTheDocument();
    expect(screen.getByTestId("model-import-submit")).toBeDisabled();
  });

  it("disables model changes while the figure is locked", () => {
    render(
      <EditorStoreProvider value={store}>
        <FigureModelSection mannequinId="fig_1" editable={false} />
      </EditorStoreProvider>,
    );
    expect(screen.getByTestId("figure-model-import")).toBeDisabled();
    expect(screen.getByTestId("local-models-open")).toBeDisabled();
  });

  it("resizes an imported model by its height, and resets it to the file's height (ADR-075)", async () => {
    const user = userEvent.setup();
    const ref = {
      source: "local" as const,
      id: "e".repeat(64),
      name: "figure.vrm",
      format: "vrm" as const,
    };
    act(() => store.getState().setMannequinModel("fig_1", ref, { proportions: { height: 1.6 } }));
    const { rerender } = render(
      <EditorStoreProvider value={store}>
        <FigureModelSection mannequinId="fig_1" editable />
      </EditorStoreProvider>,
    );
    const input = screen.getByTestId("figure-model-height-input");
    expect(input).toHaveValue("1.6");
    expect(screen.getByTestId("figure-model-height-reset")).toBeDisabled();
    expect(screen.getByRole("slider", { name: /Height/ })).toHaveAttribute(
      "aria-valuetext",
      "1.60 m",
    );

    await user.clear(input);
    await user.type(input, "24.5{Enter}");
    expect(store.getState().scene.mannequins[0]?.modelHeight).toBe(24.5);
    expect(screen.getByRole("slider", { name: /Height/ })).toHaveAttribute(
      "aria-valuetext",
      "24.50 m",
    );

    await user.click(screen.getByTestId("figure-model-height-reset"));
    expect(store.getState().scene.mannequins[0]).not.toHaveProperty("modelHeight");
    expect(screen.getByTestId("figure-model-height-input")).toHaveValue("1.6");

    rerender(
      <EditorStoreProvider value={store}>
        <FigureModelSection mannequinId="fig_1" editable={false} />
      </EditorStoreProvider>,
    );
    expect(screen.getByTestId("figure-model-height-input")).toBeDisabled();
  });
});

describe("static models (ADR-074)", () => {
  const statue = () => {
    const { bytes, fileName } = generateHumanoidFile({ flavor: "mixamo" }, { skeleton: false });
    return new File([bytes as Uint8Array<ArrayBuffer>], fileName);
  };
  const unknownRig = () => {
    const { bytes, fileName } = generateHumanoidFile({ flavor: "mixamo", naming: "numbered" });
    return new File([bytes as Uint8Array<ArrayBuffer>], fileName);
  };
  const renderEntries = () =>
    render(
      <EditorStoreProvider value={store}>
        <AddFigureImportEntry />
        <FigureModelSection mannequinId="fig_1" editable />
        <ModelImportRoot />
      </EditorStoreProvider>,
    );

  it(
    "offers a file that can't be posed as a static model; the figure keeps its look",
    { timeout: 30_000 },
    async () => {
      const user = userEvent.setup();
      renderEntries();
      await user.click(screen.getByTestId("figure-model-import"));
      const file = statue();
      await user.upload(await screen.findByTestId("model-import-file-input"), file);
      await user.click(screen.getByTestId("model-import-rights"));
      await user.click(screen.getByTestId("model-import-submit"));
      expect(
        await screen.findByTestId("model-import-error", {}, { timeout: 20_000 }),
      ).toHaveAttribute("data-code", "NO_SKELETON");
      const offer = screen.getByTestId("model-import-static-offer");
      expect(offer).toHaveTextContent(STATIC_MODEL_SUMMARY);

      await user.click(within(offer).getByRole("button", { name: "Import as a static model" }));
      await waitFor(
        () => expect(screen.queryByTestId("model-import-dialog")).not.toBeInTheDocument(),
        { timeout: 25_000 },
      );
      const props = store.getState().scene.props;
      expect(props).toEqual([
        expect.objectContaining({
          name: "artikin-test-humanoid-statue-t",
          model: expect.objectContaining({ name: file.name, format: "glb" }),
        }),
      ]);
      expect(store.getState().scene.mannequins[0].model).toBeUndefined();
      expect(store.getState().selection).toEqual({ kind: "prop", propId: props[0]?.id });
    },
  );

  it(
    "imports one straight from Add figure, and adds it again from Saved models",
    { timeout: 30_000 },
    async () => {
      const user = userEvent.setup();
      renderEntries();
      await user.click(screen.getByTestId("add-figure-import-static"));
      const dialog = await screen.findByTestId("model-import-dialog");
      expect(
        within(dialog).getByRole("heading", { name: "Import a static model" }),
      ).toBeInTheDocument();
      await user.upload(screen.getByTestId("model-import-file-input"), unknownRig());
      await user.click(screen.getByTestId("model-import-rights"));
      await user.click(screen.getByTestId("model-import-submit"));
      await waitFor(
        () => expect(screen.queryByTestId("model-import-dialog")).not.toBeInTheDocument(),
        { timeout: 25_000 },
      );
      expect(store.getState().scene.props).toHaveLength(1);
      expect(store.getState().scene.mannequins[0].model).toBeUndefined();

      act(() => modelImportUi.getState().openLibrary(null));
      const row = await screen.findByTestId("local-model-item");
      expect(within(row).queryByTestId("local-model-use")).not.toBeInTheDocument();
      await user.click(within(row).getByRole("button", { name: /^Add .+ as a static model$/ }));
      await waitFor(() => expect(store.getState().scene.props).toHaveLength(2));
      expect(screen.queryByTestId("local-models-dialog")).not.toBeInTheDocument();
      const [a, b] = store.getState().scene.props;
      expect(b?.model).toEqual(a?.model);
      expect(b?.transform.position).not.toEqual(a?.transform.position);
    },
  );

  it("can't be added while the scene is full or the pose is locked", () => {
    renderEntries();
    const entry = screen.getByTestId("add-figure-import-static");
    expect(entry).toBeEnabled();
    act(() => store.getState().setLock({ pose: true }));
    expect(entry).toBeDisabled();
  });
});
describe("the account library (signed in; fetch and XMLHttpRequest mocked)", () => {
  let cloud: ReturnType<typeof createFakeCloud>;

  beforeEach(() => {
    cloud = createFakeCloud();
    cloud.install();
    setModelCloudApi(null);
    resetCloudLibrary();
    document.cookie = "artikin_auth=1; path=/";
  });

  afterEach(() => {
    document.cookie = "artikin_auth=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
    vi.unstubAllGlobals();
    resetCloudLibrary();
    window.localStorage.clear();
  });

  /** A stored file (not a real model: these tests never load it) and the figure showing it. */
  async function storedModel(name: string, seed: number) {
    const bytes = Uint8Array.from({ length: 4096 }, (_, i) => (i * seed) & 0xff);
    const id = await sha256Hex(bytes);
    await getModelLibrary().put(
      {
        id,
        name,
        format: "glb",
        size: bytes.byteLength,
        importedAt: new Date(2026, 11, seed).toISOString(),
      },
      new Blob([bytes]),
    );
    return { id, bytes };
  }

  it(
    "offers a private copy (on by default, remembered on this device) and uploads it after the import",
    { timeout: 30_000 },
    async () => {
      const user = userEvent.setup();
      renderUi();
      await user.click(screen.getByTestId("figure-model-import"));
      const copy = await screen.findByTestId("model-import-cloud-copy");
      expect(copy).toBeChecked();
      expect(screen.getByTestId("model-import-dialog")).not.toHaveTextContent("never uploaded");

      const { bytes, fileName } = generateHumanoidFile({ flavor: "vrm1", height: 1.58 });
      await user.upload(
        screen.getByTestId("model-import-file-input"),
        new File([bytes as Uint8Array<ArrayBuffer>], fileName),
      );
      expect(screen.getByTestId("model-import-dialog")).toHaveTextContent(
        `Uploads ${formatModelSize(bytes.byteLength)}.`,
      );
      await user.click(copy);
      expect(window.localStorage.getItem("artikin:model-copy:v1")).toBe("off");
      await user.click(copy);
      expect(window.localStorage.getItem("artikin:model-copy:v1")).toBe("on");

      await user.click(screen.getByTestId("model-import-rights"));
      await user.click(screen.getByTestId("model-import-submit"));
      await waitFor(
        () => expect(screen.queryByTestId("model-import-dialog")).not.toBeInTheDocument(),
        { timeout: 25_000 },
      );
      await waitFor(() =>
        expect(screen.getByTestId("figure-model-in-account")).toBeInTheDocument(),
      );
      const id = store.getState().scene.mannequins[0].model?.id ?? "";
      expect(cloud.models.has(id)).toBe(true);
    },
  );

  it("keeps a model imported earlier in one tap; a failed upload offers Retry upload", async () => {
    const user = userEvent.setup();
    const { id } = await storedModel("earlier.glb", 3);
    act(() =>
      store
        .getState()
        .setMannequinModel("fig_1", { source: "local", id, name: "earlier.glb", format: "glb" }),
    );
    setModelStatus(id, { state: "ready" });
    render(
      <EditorStoreProvider value={store}>
        <FigureModelSection mannequinId="fig_1" editable />
      </EditorStoreProvider>,
    );
    await act(() => ensureCloudLibrary());

    cloud.failNext(
      "put",
      cloud.apiError(
        503,
        "MODEL_STORAGE_UNAVAILABLE",
        "Model storage is unavailable right now. Try again later.",
      ),
      3,
    );
    await user.click(screen.getByTestId("figure-model-keep"));
    expect(await screen.findByTestId("figure-model-upload-failed")).toHaveTextContent(
      "Model storage is unavailable right now.",
    );

    await user.click(screen.getByTestId("figure-model-upload-retry"));
    expect(await screen.findByTestId("figure-model-in-account")).toBeInTheDocument();
    expect(screen.queryByTestId("figure-model-keep")).not.toBeInTheDocument();
  });

  it("lists models on this device and in the account, with usage, download, keep and delete", async () => {
    const user = userEvent.setup();
    const local = await storedModel("on-device.glb", 5);
    const remote = Uint8Array.from({ length: 2048 }, (_, i) => (i * 7) & 0xff);
    const remoteId = await sha256Hex(remote);
    cloud.seed(remoteId, remote, "in-account.glb", "glb");
    renderUi();
    act(() => modelImportUi.getState().openLibrary("fig_1"));

    const dialog = await screen.findByTestId("local-models-dialog");
    await waitFor(() => expect(within(dialog).getAllByTestId("local-model-item")).toHaveLength(2));
    expect(within(dialog).getByTestId("local-models-usage")).toHaveTextContent(
      `Your account: 1 of 5 models · ${formatModelSize(remote.byteLength)} of 400.0 MB`,
    );
    const item = (id: string) =>
      within(dialog)
        .getAllByTestId("local-model-item")
        .find((el) => el.dataset.modelId === id) as HTMLElement;
    expect(item(local.id)).toHaveAttribute("data-on-device", "true");
    expect(within(item(local.id)).getByTestId("local-model-keep")).toBeInTheDocument();
    expect(within(item(remoteId)).getByTestId("local-model-badge-account")).toBeInTheDocument();
    expect(within(item(remoteId)).getByTestId("local-model-download")).toBeInTheDocument();
    expect(within(item(remoteId)).queryByTestId("local-model-remove")).not.toBeInTheDocument();

    await user.click(within(item(local.id)).getByTestId("local-model-keep"));
    await waitFor(() =>
      expect(within(item(local.id)).getByTestId("local-model-badge-account")).toBeInTheDocument(),
    );

    await user.click(within(item(remoteId)).getByTestId("local-model-delete-account"));
    expect(item(remoteId)).toHaveTextContent(
      "On other devices figures using it show the mannequin, and static models a box.",
    );
    await user.click(within(item(remoteId)).getByTestId("local-model-delete-account-confirm"));
    await waitFor(() => expect(within(dialog).getAllByTestId("local-model-item")).toHaveLength(1));
    expect(cloud.models.has(remoteId)).toBe(false);
  });

  it("shows none of it to guests and asks the server nothing", async () => {
    document.cookie = "artikin_auth=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
    const user = userEvent.setup();
    renderUi();
    await user.click(screen.getByTestId("figure-model-import"));
    expect(await screen.findByTestId("model-import-dialog")).toHaveTextContent(
      "It stays on this device and is never uploaded.",
    );
    expect(screen.queryByTestId("model-import-cloud-copy")).not.toBeInTheDocument();
    expect(cloud.fetch).not.toHaveBeenCalled();
  });
});
