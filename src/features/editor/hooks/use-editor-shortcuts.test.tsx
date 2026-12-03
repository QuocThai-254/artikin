import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createEditorStore } from "../store/editor-store";
import { TOAST_EXIT_MS, bridgeNoticeToasts, handleEditorKey } from "./use-editor-shortcuts";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { warning: vi.fn() }) }));

const press = (store: ReturnType<typeof createEditorStore>, key: string) =>
  handleEditorKey(store, new KeyboardEvent("keydown", { key }));

describe("editor shortcuts — locks", () => {
  it("V toggles only the view lock; L locks pose, lights and view together", () => {
    const store = createEditorStore();
    press(store, "v");
    expect(store.getState().scene.lock).toEqual({ pose: false, lights: false, view: true });
    press(store, "V");
    expect(store.getState().scene.lock).toEqual({ pose: false, lights: false, view: false });
    press(store, "l");
    expect(store.getState().scene.lock).toEqual({ pose: true, lights: true, view: true });
  });

  it("view keys, F and T do nothing to the camera while the view is locked", () => {
    const store = createEditorStore();
    press(store, "v");
    const command = store.getState().cameraCommand;
    for (const key of ["1", "2", "5", "f", "t"]) expect(press(store, key)).toBe(true);
    expect(store.getState().cameraCommand).toBe(command);
    expect(store.getState().turntable.enabled).toBe(false);
    press(store, "v");
    press(store, "1");
    expect(store.getState().cameraCommand).toMatchObject({ kind: "view", view: "front" });
  });
});

describe("notice toasts", () => {
  type Options = { id: string; onAutoClose: () => void; onDismiss: () => void };
  const calls = () => [...vi.mocked(toast).mock.calls, ...vi.mocked(toast.warning).mock.calls] as unknown as [string, Options][];
  const lastCall = () => calls().at(-1) as [string, Options];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(toast).mockClear();
    vi.mocked(toast.warning).mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it("updates the group's toast in place while it is on screen", () => {
    const store = createEditorStore();
    const stop = bridgeNoticeToasts(store);
    store.getState().notify("Pose locked", "info", "lock");
    store.getState().notify("Pose locked — unlock to edit", "warning", "lock");
    expect(vi.mocked(toast).mock.calls[0]?.[1]).toMatchObject({ id: "notice-lock" });
    expect(vi.mocked(toast.warning).mock.calls[0]).toEqual(["Pose locked — unlock to edit", expect.objectContaining({ id: "notice-lock" })]);
    stop();
  });

  it("shows a notice that arrives while the group's toast is closing once it is gone, as a new toast", () => {
    const store = createEditorStore();
    const stop = bridgeNoticeToasts(store);
    store.getState().notify("Pose locked", "info", "lock");
    lastCall()[1].onAutoClose();
    vi.advanceTimersByTime(100);
    store.getState().notify("Pose locked — unlock to edit", "warning", "lock");
    expect(toast.warning).not.toHaveBeenCalled();
    vi.advanceTimersByTime(TOAST_EXIT_MS);
    const [message, options] = lastCall();
    expect(message).toBe("Pose locked — unlock to edit");
    expect(options.id).not.toBe("notice-lock");
    // Later notices of the group update the new toast.
    store.getState().notify("Pose unlocked", "info", "lock");
    expect(lastCall()[1].id).toBe(options.id);
    stop();
  });

  it("shows a notice at once after the group's toast is gone; unsubscribing drops a waiting one", () => {
    const store = createEditorStore();
    const stop = bridgeNoticeToasts(store);
    store.getState().notify("Pose locked", "info", "lock");
    lastCall()[1].onDismiss();
    vi.advanceTimersByTime(TOAST_EXIT_MS);
    store.getState().notify("Pose unlocked", "info", "lock");
    expect(calls()).toHaveLength(2);
    expect(lastCall()[1].id).not.toBe("notice-lock");

    lastCall()[1].onAutoClose();
    store.getState().notify("Pose locked", "info", "lock");
    stop();
    vi.advanceTimersByTime(TOAST_EXIT_MS);
    expect(calls()).toHaveLength(2);
  });
});