/**
 * Humanoid bone mapping from node names (S8, pure), for GLB rigs without a VRM mapping. Every naming
 * convention in `name-conventions.ts` reads the file's node names; numbered chains (`spine_01…05`,
 * `DEF-spine.00N`), finger numbering and ambiguous names ("Leg") are resolved across the whole file,
 * and the first convention (in order) that names every required bone wins. When none does, the one
 * that names the most is returned, so errors can list what is missing. VRM files carry their own
 * mapping (VRMC_vrm / VRM humanoid extension) and do not use this.
 */

import {
  BONE_NAME_CONVENTIONS,
  type BoneCandidate,
  type BoneNameConvention,
  type BoneNameConventionId,
  EXCLUDED,
  type Side,
  type ThumbWord,
} from "./name-conventions";
import { type ModelHumanBoneName, REQUIRED_MODEL_BONES } from "./rig-source";

export { canonicalBoneToken, mixamoBoneFromName } from "./name-conventions";
export type { BoneNameConventionId } from "./name-conventions";

/** Helper nodes some importers insert between bones ("LeftUpLeg_$AssimpFbx$_Rotation"). */
const HELPER_NODE = /\$AssimpFbx\$/i;
/** Exporter decorations that only make names unique: "Hips_01", "Hips.001", "Spine1_022". */
const EXPORTER_SUFFIX = /[._]\d{1,3}$/;
/** Rank penalty of a node that is not a skin joint (a mesh named "Head", a control bone). */
const NOT_A_JOINT = 100;

type Mapping = Partial<Record<ModelHumanBoneName, number>>;

/** One node's reading: the candidate, its node index and its rank (lower wins). */
interface Entry<C extends BoneCandidate = BoneCandidate> {
  index: number;
  candidate: C;
  rank: number;
}
type EntryOf<K extends BoneCandidate["kind"]> = Entry<Extract<BoneCandidate, { kind: K }>>;

/** Readings grouped by kind. */
function partition(entries: readonly Entry[]) {
  const out = {
    bone: [] as EntryOf<"bone">[],
    chain: [] as EntryOf<"chain">[],
    digit: [] as EntryOf<"digit">[],
    thumbWord: [] as EntryOf<"thumb-word">[],
    leg: [] as EntryOf<"leg">[],
  };
  for (const { index, rank, candidate } of entries) {
    switch (candidate.kind) {
      case "bone":
        out.bone.push({ index, rank, candidate });
        break;
      case "chain":
        out.chain.push({ index, rank, candidate });
        break;
      case "digit":
        out.digit.push({ index, rank, candidate });
        break;
      case "thumb-word":
        out.thumbWord.push({ index, rank, candidate });
        break;
      case "leg":
        out.leg.push({ index, rank, candidate });
        break;
    }
  }
  return out;
}

/** The node name without namespaces: "Armature|rig:LeftArm" → "LeftArm". */
function baseName(name: string): string {
  const trimmed = name.trim();
  return trimmed.slice(Math.max(trimmed.lastIndexOf(":"), trimmed.lastIndexOf("|")) + 1);
}

/** A convention's reading of a name, retried once without an exporter suffix. */
function readName(convention: BoneNameConvention, name: string): BoneCandidate | null {
  const reading = convention.read(name);
  if (reading === EXCLUDED) return null;
  if (reading) return reading;
  const suffix = EXPORTER_SUFFIX.exec(name);
  if (!suffix) return null;
  const retried = convention.read(name.slice(0, suffix.index));
  return retried === EXCLUDED ? null : retried;
}

const THUMB_SEGMENTS = ["Metacarpal", "Proximal", "Distal"] as const;
const FINGER_SEGMENTS = ["Proximal", "Intermediate", "Distal"] as const;

/** Resolves one convention's readings into a mapping: the lowest rank wins, then the first node. */
function resolve(entries: readonly Entry[]): Mapping {
  const best = new Map<ModelHumanBoneName, { index: number; rank: number }>();
  const offer = (bone: ModelHumanBoneName, index: number, rank: number) => {
    const current = best.get(bone);
    if (!current || rank < current.rank || (rank === current.rank && index < current.index))
      best.set(bone, { index, rank });
  };
  const by = partition(entries);

  for (const entry of by.bone) offer(entry.candidate.bone, entry.index, entry.rank);

  // Numbered chains: the preferred node of each link number. Chain-derived bones rank after names
  // that say the bone outright ("Chest" beats the middle link of "Spine…Spine2").
  const chainLinks = (chain: "torso" | "neck" | "axial") => {
    const links = new Map<number, EntryOf<"chain">>();
    for (const entry of by.chain) {
      if (entry.candidate.chain !== chain) continue;
      const current = links.get(entry.candidate.at);
      if (!current || entry.rank < current.rank) links.set(entry.candidate.at, entry);
    }
    return { links, numbers: [...links.keys()].sort((a, b) => a - b) };
  };
  const fromChain = (bone: ModelHumanBoneName, entry: EntryOf<"chain"> | undefined) => {
    if (entry) offer(bone, entry.index, entry.rank + 1);
  };
  const torso = chainLinks("torso");
  if (torso.numbers.length) {
    // spine = the first link, chest = the middle one, upper chest = the last (3+ links).
    const link = (i: number) => torso.links.get(torso.numbers[i]);
    const count = torso.numbers.length;
    fromChain("spine", link(0));
    if (count >= 2) fromChain("chest", link(Math.ceil((count - 1) / 2)));
    if (count >= 3) fromChain("upperChest", link(count - 1));
  }
  const neck = chainLinks("neck");
  if (neck.numbers.length) fromChain("neck", neck.links.get(neck.numbers[0]));
  const axial = chainLinks("axial");
  if (axial.numbers.length) {
    // One chain numbered from the hips: hips, spine, chest, upper chest, two neck links, head (0…6);
    // shorter chains end with the head, after one neck link.
    const at = (n: number | null) => (n === null ? undefined : axial.links.get(n));
    const last = axial.numbers[axial.numbers.length - 1];
    const head = last >= 2 ? last : null;
    const neckLink = last >= 6 ? 4 : last - 1 >= 2 ? last - 1 : null;
    const top = neckLink ?? head ?? Infinity;
    fromChain("hips", at(0));
    fromChain("spine", at(1));
    if (2 < top) fromChain("chest", at(2));
    if (3 < top) fromChain("upperChest", at(3));
    fromChain("neck", at(neckLink));
    fromChain("head", at(head));
  }

  // Fingers numbered from 0 or 1: thumbs 0…2 or 1…3; other fingers 1…3 (0 = metacarpal) or 0…2.
  const digits = new Map<string, EntryOf<"digit">[]>();
  for (const entry of by.digit) {
    const key = `${entry.candidate.side}${entry.candidate.finger}`;
    digits.set(key, [...(digits.get(key) ?? []), entry]);
  }
  for (const list of digits.values()) {
    const { side, finger } = list[0].candidate;
    const present = new Set(list.map((e) => e.candidate.at));
    const thumb = finger === "Thumb";
    const base = thumb ? (present.has(0) ? 0 : 1) : present.has(0) && !present.has(3) ? 0 : 1;
    for (const entry of list) {
      const segment = (thumb ? THUMB_SEGMENTS : FINGER_SEGMENTS)[entry.candidate.at - base];
      if (segment)
        offer(`${side}${finger}${segment}` as ModelHumanBoneName, entry.index, entry.rank);
    }
  }

  // Thumb words: proximal/intermediate/distal without a metacarpal is the older numbering, one lower.
  for (const side of ["left", "right"] as const satisfies readonly Side[]) {
    const list = by.thumbWord.filter((e) => e.candidate.side === side);
    const words = new Set(list.map((e) => e.candidate.word));
    const older = words.has("intermediate") && !words.has("metacarpal");
    const segment: Record<ThumbWord, string | null> = older
      ? { metacarpal: null, proximal: "Metacarpal", intermediate: "Proximal", distal: "Distal" }
      : { metacarpal: "Metacarpal", proximal: "Proximal", intermediate: null, distal: "Distal" };
    for (const entry of list) {
      const s = segment[entry.candidate.word];
      if (s) offer(`${side}Thumb${s}` as ModelHumanBoneName, entry.index, entry.rank);
    }
  }

  // "Leg" is the lower leg next to an explicit upper leg (UpLeg + Leg), else the upper leg (Leg + Shin).
  for (const entry of by.leg) {
    const { side } = entry.candidate;
    const upper = by.bone.some((e) => e.candidate.bone === `${side}UpperLeg`);
    offer(
      `${side}${upper ? "LowerLeg" : "UpperLeg"}` as ModelHumanBoneName,
      entry.index,
      entry.rank + 1,
    );
  }

  const out: Mapping = {};
  for (const [bone, { index }] of best) out[bone] = index;
  return out;
}

export interface HumanoidNameMatch {
  /** Bone → index into the names. */
  bones: Mapping;
  /** The naming convention the bones were read with (null: nothing was recognised). */
  convention: BoneNameConventionId | null;
}

export interface HumanoidNameOptions {
  /**
   * Indices of the nodes that are skin joints. When given, joints win over same-named other nodes
   * (a mesh called "Head", a control bone).
   */
  joints?: ReadonlySet<number>;
}

/** Reads the humanoid bones from node names in depth-first order (the first node wins ties). */
export function recognizeHumanoidNames(
  names: readonly string[],
  options: HumanoidNameOptions = {},
): HumanoidNameMatch {
  const joints = options.joints?.size ? options.joints : null;
  const plain = names.map((name) => (HELPER_NODE.test(name) ? null : baseName(name)));
  let best: (HumanoidNameMatch & { required: number; total: number }) | null = null;
  for (const convention of BONE_NAME_CONVENTIONS) {
    const entries: Entry[] = [];
    plain.forEach((name, index) => {
      const candidate = name ? readName(convention, name) : null;
      if (!candidate) return;
      const own =
        candidate.kind === "bone" || candidate.kind === "chain" ? (candidate.rank ?? 0) : 0;
      entries.push({
        index,
        candidate,
        rank: own + (joints && !joints.has(index) ? NOT_A_JOINT : 0),
      });
    });
    if (!entries.length) continue;
    const bones = resolve(entries);
    const required = REQUIRED_MODEL_BONES.filter((bone) => bones[bone] !== undefined).length;
    if (required === REQUIRED_MODEL_BONES.length) return { bones, convention: convention.id };
    const total = Object.keys(bones).length;
    if (!best || required > best.required || (required === best.required && total > best.total)) {
      best = { bones, convention: convention.id, required, total };
    }
  }
  return best
    ? { bones: best.bones, convention: best.convention }
    : { bones: {}, convention: null };
}

/** Maps node names to humanoid bones (see `recognizeHumanoidNames`). Returns bone → index into `names`. */
export function mapHumanoidByNames(
  names: readonly string[],
  options?: HumanoidNameOptions,
): Mapping {
  return recognizeHumanoidNames(names, options).bones;
}
