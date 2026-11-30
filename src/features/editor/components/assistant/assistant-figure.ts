import { useEditor } from "../../store/context";

/** The figure the assistant is about: the selected one, else the first (null in an empty scene). */
export function useAssistantTargetFigure() {
  return useEditor((s) => {
    const id = s.selection.kind === "mannequin" || s.selection.kind === "bone" ? s.selection.mannequinId : null;
    return s.scene.mannequins.find((m) => m.id === id) ?? s.scene.mannequins[0] ?? null;
  });
}
