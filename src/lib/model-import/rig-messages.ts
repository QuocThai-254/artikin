/**
 * Error copy for models that can't become a posable figure (S8, pure). Neutral wording: bone names
 * and file formats only, no product names.
 */

import { REQUIRED_MODEL_BONES } from "./rig-source";

/** Bone names quoted from the file in an error (at most). */
export const MAX_EXAMPLE_BONE_NAMES = 8;
const MAX_EXAMPLE_LENGTH = 32;

/** "leftUpperArm" → "left upper arm". */
export function boneLabel(bone: string): string {
  return bone.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
}

/** Up to eight of the file's bone names, printable and short. */
export function exampleBoneNames(names: readonly string[]): string[] {
  const out: string[] = [];
  for (const name of names) {
    let clean = "";
    for (const ch of name) clean += ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f ? " " : ch;
    clean = clean.replace(/\s+/g, " ").trim();
    if (!clean || out.includes(clean)) continue;
    out.push(
      [...clean].length > MAX_EXAMPLE_LENGTH
        ? `${[...clean].slice(0, MAX_EXAMPLE_LENGTH - 1).join("")}…`
        : clean,
    );
    if (out.length === MAX_EXAMPLE_BONE_NAMES) break;
  }
  return out;
}

export const NO_SKELETON_MESSAGE =
  "This model has no skeleton, so it can't be posed. Add a humanoid skeleton (a rig) to it in a 3D modelling tool, or import a VRM file instead.";

const RENAME_HINT =
  "To fix it, rename the bones in a 3D modelling tool to common humanoid names (Hips, Spine, Head, LeftArm, LeftForeArm, LeftHand, LeftUpLeg, LeftLeg, LeftFoot, …), or export the model as a VRM with a humanoid bone mapping.";

/** A skeleton was found, but not the humanoid bones Artikin needs. */
export function unrecognisedRigMessage(
  skeleton: { boneCount: number; names: readonly string[] },
  missing: readonly string[],
): string {
  const examples = exampleBoneNames(skeleton.names);
  const count = `${skeleton.boneCount} ${skeleton.boneCount === 1 ? "bone" : "bones"}`;
  const more = skeleton.boneCount > examples.length ? ", …" : "";
  const sample = examples.length ? ` (for example ${examples.join(", ")}${more})` : "";
  const found = REQUIRED_MODEL_BONES.length - missing.length;
  const lead =
    found <= 0
      ? `Artikin couldn't find a humanoid skeleton in this model: none of its ${count}${sample} is named like the hips, spine, head, arms, hands, legs or feet.`
      : `Artikin recognised only ${found} of the ${REQUIRED_MODEL_BONES.length} humanoid bones it needs in this model's skeleton (${count}${examples.length ? `, for example ${examples.join(", ")}${more}` : ""}). Missing: ${missing.map(boneLabel).join(", ")}.`;
  return `${lead} ${RENAME_HINT}`;
}

/** A VRM whose humanoid mapping lacks required bones. */
export function incompleteVrmMessage(missing: readonly string[]): string {
  return `This VRM's humanoid bone mapping is incomplete (missing: ${missing.map(boneLabel).join(", ")}). Complete the mapping in a 3D modelling tool and export the VRM again.`;
}
