/**
 * Humanoid bone-name conventions (S8, pure). Each convention reads one node name as a candidate
 * humanoid bone; `name-map.ts` resolves numbered chains and context-dependent names across the whole
 * file and picks the convention that fits it. Conventions are described by their naming patterns
 * only. VRM files carry their own humanoid mapping and never come here.
 */

import type { ModelHumanBoneName } from "./rig-source";

export type Side = "left" | "right";
export type Finger = "Thumb" | "Index" | "Middle" | "Ring" | "Little";
export type ThumbWord = "metacarpal" | "proximal" | "intermediate" | "distal";

/** What a convention reads from one node name. */
export type BoneCandidate =
  /** A humanoid bone; among the candidates for one bone the lowest rank wins (default 0). */
  | { kind: "bone"; bone: ModelHumanBoneName; rank?: number }
  /**
   * A link of a numbered chain, resolved per file: `torso` (spine links above the hips), `neck`, or
   * `axial` (one chain from the hips to the head, numbered from the hips).
   */
  | { kind: "chain"; chain: "torso" | "neck" | "axial"; at: number; rank?: number }
  /** A finger segment numbered from 0 or from 1: the numbering is resolved per side and finger. */
  | { kind: "digit"; side: Side; finger: Finger; at: number }
  /** A thumb segment named by word: the two humanoid numberings use the same words differently. */
  | { kind: "thumb-word"; side: Side; word: ThumbWord }
  /** "Leg": the lower leg when the same side also has an upper-leg name, else the upper leg. */
  | { kind: "leg"; side: Side };

/** A helper, twist or control node that must never be mapped, even without its numeric suffix. */
export const EXCLUDED = "excluded";
export type ConventionReading = BoneCandidate | typeof EXCLUDED | null;

export type BoneNameConventionId =
  | "mixamo"
  | "snake-case"
  | "bip-prefix"
  | "deform-prefix"
  | "j-bip-prefix"
  | "cc-base-prefix"
  | "bend-twist"
  | "japanese"
  | "generic";

export interface BoneNameConvention {
  id: BoneNameConventionId;
  /** Reads one node name (namespaces such as `rig:` or `Armature|` already removed). */
  read(name: string): ConventionReading;
}

const SIDES: Record<string, Side> = { l: "left", r: "right", left: "left", right: "right" };
const THUMB_SEGMENTS = ["Metacarpal", "Proximal", "Distal"] as const;
const FINGER_SEGMENTS = ["Proximal", "Intermediate", "Distal"] as const;

const sided = (side: Side, suffix: string) => `${side}${suffix}` as ModelHumanBoneName;
const bone = (name: ModelHumanBoneName, rank = 0): BoneCandidate => ({
  kind: "bone",
  bone: name,
  rank,
});

/** Segment `n` (1-based) of a finger in a convention whose numbering is fixed. */
function fixedFinger(side: Side, finger: Finger, n: number): BoneCandidate | null {
  const segment = (finger === "Thumb" ? THUMB_SEGMENTS : FINGER_SEGMENTS)[n - 1];
  return segment ? bone(sided(side, `${finger}${segment}`)) : null;
}

// ── Mixamo-style: Hips, Spine1, LeftArm, LeftForeArm, LeftUpLeg, LeftLeg, LeftHandIndex1 ─────

const MIXAMO_TOKENS: Record<string, ModelHumanBoneName> = {
  hips: "hips",
  spine: "spine",
  spine1: "chest",
  spine2: "upperChest",
  neck: "neck",
  head: "head",
};
const MIXAMO_SIDE_TOKENS: Record<string, string> = {
  shoulder: "Shoulder",
  arm: "UpperArm",
  forearm: "LowerArm",
  hand: "Hand",
  upleg: "UpperLeg",
  leg: "LowerLeg",
  foot: "Foot",
  toebase: "Toes",
  handthumb1: "ThumbMetacarpal",
  handthumb2: "ThumbProximal",
  handthumb3: "ThumbDistal",
};
const MIXAMO_FINGERS: Record<string, string> = {
  index: "Index",
  middle: "Middle",
  ring: "Ring",
  pinky: "Little",
};
const MIXAMO_SEGMENTS: Record<string, string> = {
  "1": "Proximal",
  "2": "Intermediate",
  "3": "Distal",
};

/** Strips namespaces and the "mixamorig" prefix: "mixamorig1:LeftHandIndex2" → "lefthandindex2". */
export function canonicalBoneToken(name: string): string {
  let token = name.trim();
  const colon = token.lastIndexOf(":");
  if (colon >= 0) token = token.slice(colon + 1);
  token = token.replace(/^mixamorig\d*[_.|]?/i, "");
  return token.replace(/[\s_.-]/g, "").toLowerCase();
}

/** Humanoid bone for a Mixamo-style node name, or null. */
export function mixamoBoneFromName(name: string): ModelHumanBoneName | null {
  const token = canonicalBoneToken(name);
  if (MIXAMO_TOKENS[token]) return MIXAMO_TOKENS[token];
  const side = token.startsWith("left") ? "left" : token.startsWith("right") ? "right" : null;
  if (!side) return null;
  const rest = token.slice(side.length);
  if (MIXAMO_SIDE_TOKENS[rest]) return sided(side, MIXAMO_SIDE_TOKENS[rest]);
  const finger = /^hand(index|middle|ring|pinky)([123])$/.exec(rest);
  if (finger) return sided(side, `${MIXAMO_FINGERS[finger[1]]}${MIXAMO_SEGMENTS[finger[2]]}`);
  return null;
}

const mixamo: BoneNameConvention = {
  id: "mixamo",
  read(name) {
    const found = mixamoBoneFromName(name);
    return found ? bone(found) : null;
  },
};

// ── snake_case with _l/_r: pelvis, spine_01…05, neck_01, clavicle_l, upperarm_l, ball_l, thumb_01_l ─

const SNAKE_LIMBS: Record<string, string> = {
  clavicle: "Shoulder",
  upperarm: "UpperArm",
  lowerarm: "LowerArm",
  hand: "Hand",
  thigh: "UpperLeg",
  calf: "LowerLeg",
  foot: "Foot",
  ball: "Toes",
};
const SNAKE_FINGERS: Record<string, Finger> = {
  thumb: "Thumb",
  index: "Index",
  middle: "Middle",
  ring: "Ring",
  pinky: "Little",
};

const snakeCase: BoneNameConvention = {
  id: "snake-case",
  read(name) {
    const n = name.toLowerCase();
    if (n === "pelvis") return bone("hips");
    if (n === "head") return bone("head");
    const chain = /^(spine|neck)_(\d{1,2})$/.exec(n);
    if (chain)
      return {
        kind: "chain",
        chain: chain[1] === "spine" ? "torso" : "neck",
        at: Number(chain[2]),
      };
    const limb = /^([a-z]+)_([lr])$/.exec(n);
    if (limb && SNAKE_LIMBS[limb[1]]) return bone(sided(SIDES[limb[2]], SNAKE_LIMBS[limb[1]]));
    const finger = /^([a-z]+)_(\d{2})_([lr])$/.exec(n);
    if (finger && SNAKE_FINGERS[finger[1]])
      return fixedFinger(SIDES[finger[3]], SNAKE_FINGERS[finger[1]], Number(finger[2]));
    return null;
  },
};

// ── Numbered "Bip" prefix: Bip001 Pelvis, Bip001 Spine1, Bip001 L UpperArm, Bip001 L Finger01 ───

const BIP_LIMBS: Record<string, string> = {
  clavicle: "Shoulder",
  upperarm: "UpperArm",
  forearm: "LowerArm",
  hand: "Hand",
  thigh: "UpperLeg",
  calf: "LowerLeg",
  foot: "Foot",
  toe0: "Toes",
};
/** Finger0 is the thumb, Finger1…4 the index to the little finger; a second digit numbers the segment. */
const BIP_FINGERS: Finger[] = ["Thumb", "Index", "Middle", "Ring", "Little"];

const bipPrefix: BoneNameConvention = {
  id: "bip-prefix",
  read(name) {
    const prefixed = /^bip\d*[ _-]+(.+)$/i.exec(name);
    if (!prefixed) return null;
    const rest = prefixed[1].toLowerCase();
    if (rest === "pelvis") return bone("hips");
    if (rest === "head") return bone("head");
    const chain = /^(spine|neck)(\d?)$/.exec(rest);
    if (chain)
      return {
        kind: "chain",
        chain: chain[1] === "spine" ? "torso" : "neck",
        at: Number(chain[2] || 0),
      };
    const limb = /^([lr])[ _-]+([a-z]+0?)$/.exec(rest);
    if (limb && BIP_LIMBS[limb[2]]) return bone(sided(SIDES[limb[1]], BIP_LIMBS[limb[2]]));
    const finger = /^([lr])[ _-]+finger([0-4])([12]?)$/.exec(rest);
    if (finger)
      return fixedFinger(
        SIDES[finger[1]],
        BIP_FINGERS[Number(finger[2])],
        finger[3] ? Number(finger[3]) + 1 : 1,
      );
    return null;
  },
};

// ── Deform-bone prefix: DEF-spine(.00N), DEF-upper_arm.L, DEF-f_index.01.L (also without DEF-) ──

const DEFORM_LIMBS: Record<string, string> = {
  shoulder: "Shoulder",
  upper_arm: "UpperArm",
  forearm: "LowerArm",
  hand: "Hand",
  thigh: "UpperLeg",
  shin: "LowerLeg",
  foot: "Foot",
  toe: "Toes",
};
const DEFORM_FINGERS: Record<string, Finger> = {
  thumb: "Thumb",
  f_index: "Index",
  f_middle: "Middle",
  f_ring: "Ring",
  f_pinky: "Little",
};

const deformPrefix: BoneNameConvention = {
  id: "deform-prefix",
  read(name) {
    // Deform bones win over same-named unprefixed ones (controls of the same rig).
    const prefixed = /^DEF[-_.]/i.test(name);
    const rest = prefixed ? name.slice(4) : name;
    // Segments numbered after the side ("upper_arm.L.001") are parts of a bendy or twist chain.
    if (/\.[lr]\.\d+$/i.test(rest)) return EXCLUDED;
    const rank = prefixed ? 0 : 1;
    const chain = /^spine(?:\.(\d{3}))?$/i.exec(rest);
    if (chain) return { kind: "chain", chain: "axial", at: chain[1] ? Number(chain[1]) : 0, rank };
    const limb = /^([a-z_]+)[._]([lr])$/i.exec(rest);
    if (limb && DEFORM_LIMBS[limb[1].toLowerCase()])
      return bone(sided(SIDES[limb[2].toLowerCase()], DEFORM_LIMBS[limb[1].toLowerCase()]), rank);
    const finger = /^([a-z_]+)\.(\d{2})[._]([lr])$/i.exec(rest);
    const digit = finger && DEFORM_FINGERS[finger[1].toLowerCase()];
    if (finger && digit) {
      const found = fixedFinger(SIDES[finger[3].toLowerCase()], digit, Number(finger[2]));
      return found && found.kind === "bone" ? { ...found, rank } : null;
    }
    return null;
  },
};

// ── J_Bip prefix (avatar exports without the VRM extension): J_Bip_C_Hips, J_Bip_L_UpperArm, J_Bip_L_Index1 ─

const J_BIP_CENTER: Record<string, ModelHumanBoneName> = {
  hips: "hips",
  spine: "spine",
  chest: "chest",
  upperchest: "upperChest",
  neck: "neck",
  head: "head",
};
const J_BIP_LIMBS: Record<string, string> = {
  shoulder: "Shoulder",
  upperarm: "UpperArm",
  lowerarm: "LowerArm",
  hand: "Hand",
  upperleg: "UpperLeg",
  lowerleg: "LowerLeg",
  foot: "Foot",
  toebase: "Toes",
};
const J_BIP_FINGERS: Record<string, Finger> = {
  thumb: "Thumb",
  index: "Index",
  middle: "Middle",
  ring: "Ring",
  little: "Little",
};

const jBipPrefix: BoneNameConvention = {
  id: "j-bip-prefix",
  read(name) {
    const m = /^J_Bip_([CLR])_([A-Za-z]+)(\d?)$/i.exec(name);
    if (!m) return null;
    const where = m[1].toUpperCase();
    const part = m[2].toLowerCase();
    if (where === "C") return !m[3] && J_BIP_CENTER[part] ? bone(J_BIP_CENTER[part]) : null;
    const side: Side = where === "L" ? "left" : "right";
    if (m[3])
      return J_BIP_FINGERS[part] ? fixedFinger(side, J_BIP_FINGERS[part], Number(m[3])) : null;
    return J_BIP_LIMBS[part] ? bone(sided(side, J_BIP_LIMBS[part])) : null;
  },
};

// ── CC_Base prefix: CC_Base_Hip, CC_Base_Waist, CC_Base_Spine01, CC_Base_NeckTwist01, CC_Base_L_Upperarm ─

const CC_CENTER: Record<string, ModelHumanBoneName> = {
  hip: "hips",
  waist: "spine",
  spine01: "chest",
  spine02: "upperChest",
  necktwist01: "neck",
  head: "head",
};
const CC_LIMBS: Record<string, string> = {
  clavicle: "Shoulder",
  upperarm: "UpperArm",
  forearm: "LowerArm",
  hand: "Hand",
  thigh: "UpperLeg",
  calf: "LowerLeg",
  foot: "Foot",
  toebase: "Toes",
};
const CC_FINGERS: Record<string, Finger> = {
  thumb: "Thumb",
  index: "Index",
  mid: "Middle",
  ring: "Ring",
  pinky: "Little",
};

const ccBasePrefix: BoneNameConvention = {
  id: "cc-base-prefix",
  read(name) {
    const m = /^CC_Base_(?:([LR])_)?([A-Za-z]+)(\d{0,2})$/i.exec(name);
    if (!m) return null;
    const part = m[2].toLowerCase();
    if (!m[1]) {
      const center = CC_CENTER[part + m[3]];
      return center ? bone(center) : null;
    }
    const side = SIDES[m[1].toLowerCase()];
    if (m[3])
      return CC_FINGERS[part] && m[3].length === 1
        ? fixedFinger(side, CC_FINGERS[part], Number(m[3]))
        : null;
    return CC_LIMBS[part] ? bone(sided(side, CC_LIMBS[part])) : null;
  },
};

// ── Bend/Twist pairs, side letter before a capital: hip, abdomenLower, lShldrBend, lForearmBend, lThighBend ─

const BEND_CENTER: Record<string, ModelHumanBoneName> = {
  hip: "hips",
  abdomenlower: "spine",
  abdomen: "spine",
  chestlower: "chest",
  chest: "chest",
  chestupper: "upperChest",
  necklower: "neck",
  neck: "neck",
  head: "head",
};
const BEND_LIMBS: Record<string, string> = {
  collar: "Shoulder",
  shldr: "UpperArm",
  shldrbend: "UpperArm",
  forearm: "LowerArm",
  forearmbend: "LowerArm",
  hand: "Hand",
  thigh: "UpperLeg",
  thighbend: "UpperLeg",
  shin: "LowerLeg",
  foot: "Foot",
  toe: "Toes",
};
const BEND_FINGERS: Record<string, Finger> = {
  thumb: "Thumb",
  index: "Index",
  mid: "Middle",
  ring: "Ring",
  pinky: "Little",
};

const bendTwist: BoneNameConvention = {
  id: "bend-twist",
  read(name) {
    const center = BEND_CENTER[name.toLowerCase()];
    if (center) return bone(center);
    const m = /^([lr])([A-Z][A-Za-z]*?)(\d?)$/.exec(name);
    if (!m) return null;
    const side = SIDES[m[1]];
    const part = m[2].toLowerCase();
    if (m[3])
      return BEND_FINGERS[part] ? fixedFinger(side, BEND_FINGERS[part], Number(m[3])) : null;
    return BEND_LIMBS[part] ? bone(sided(side, BEND_LIMBS[part])) : null;
  },
};

// ── Japanese names with 左/右 (or a .L/.R suffix): 下半身, 上半身2, 首, 頭, 左腕, 左ひじ, 左足, 左親指０ ─

const JAPANESE_CENTER: Record<string, BoneCandidate> = {
  下半身: bone("hips"),
  // The centre bone sits near the hips and carries the whole body; used only without a lower-body bone.
  センター: bone("hips", 1),
  上半身: bone("spine"),
  上半身2: bone("chest"),
  上半身3: bone("upperChest"),
  首: bone("neck"),
  頭: bone("head"),
};
/** Limb names; "D" and "EX" variants are the deform bones of rigs that drive the plain ones by IK. */
const JAPANESE_LIMBS: Record<string, [string, number]> = {
  肩: ["Shoulder", 0],
  腕: ["UpperArm", 0],
  ひじ: ["LowerArm", 0],
  肘: ["LowerArm", 0],
  手首: ["Hand", 0],
  足: ["UpperLeg", 1],
  足D: ["UpperLeg", 0],
  ひざ: ["LowerLeg", 1],
  膝: ["LowerLeg", 1],
  ひざD: ["LowerLeg", 0],
  膝D: ["LowerLeg", 0],
  足首: ["Foot", 1],
  足首D: ["Foot", 0],
  つま先: ["Toes", 1],
  足先EX: ["Toes", 0],
};
const JAPANESE_FINGERS: Record<string, Finger> = {
  親指: "Thumb",
  人指: "Index",
  人差指: "Index",
  中指: "Middle",
  薬指: "Ring",
  小指: "Little",
};

const japanese: BoneNameConvention = {
  id: "japanese",
  read(raw) {
    // NFKC folds full-width digits and letters ("親指０", "足ＩＫ") and half-width katakana.
    let part = raw.normalize("NFKC").trim();
    let side: Side | null = null;
    if (part.startsWith("左") || part.startsWith("右")) {
      side = part.startsWith("左") ? "left" : "right";
      part = part.slice(1);
    } else {
      const suffix = /^(.+?)[._]([LR])$/i.exec(part);
      if (suffix) {
        side = SIDES[suffix[2].toLowerCase()];
        part = suffix[1];
      }
    }
    if (!side) return JAPANESE_CENTER[part] ?? null;
    const limb = JAPANESE_LIMBS[part];
    if (limb) return bone(sided(side, limb[0]), limb[1]);
    const finger = /^(\D+?)([0-3])$/.exec(part);
    if (finger && JAPANESE_FINGERS[finger[1]])
      return { kind: "digit", side, finger: JAPANESE_FINGERS[finger[1]], at: Number(finger[2]) };
    return null;
  },
};

// ── Generic: common English part names with any side marker (UpperArm.L, L_Forearm, thigh_r, LeftShin) ─

const GENERIC_CENTER: Record<string, BoneCandidate> = {
  hips: bone("hips"),
  hip: bone("hips"),
  pelvis: bone("hips", 1),
  lowerbody: bone("hips", 1),
  chest: bone("chest"),
  upperchest: bone("upperChest"),
  head: bone("head"),
};
const GENERIC_CHAINS: Record<string, "torso" | "neck"> = {
  spine: "torso",
  upperbody: "torso",
  neck: "neck",
};
const GENERIC_LIMBS: Record<string, [string, number]> = {
  shoulder: ["Shoulder", 0],
  clavicle: ["Shoulder", 0],
  collar: ["Shoulder", 0],
  collarbone: ["Shoulder", 0],
  upperarm: ["UpperArm", 0],
  uparm: ["UpperArm", 0],
  arm: ["UpperArm", 1],
  lowerarm: ["LowerArm", 0],
  forearm: ["LowerArm", 0],
  loarm: ["LowerArm", 0],
  elbow: ["LowerArm", 1],
  hand: ["Hand", 0],
  wrist: ["Hand", 1],
  upperleg: ["UpperLeg", 0],
  upleg: ["UpperLeg", 0],
  thigh: ["UpperLeg", 0],
  lowerleg: ["LowerLeg", 0],
  loleg: ["LowerLeg", 0],
  calf: ["LowerLeg", 0],
  shin: ["LowerLeg", 0],
  knee: ["LowerLeg", 1],
  foot: ["Foot", 0],
  ankle: ["Foot", 1],
  toes: ["Toes", 0],
  toe: ["Toes", 0],
  toebase: ["Toes", 0],
  ball: ["Toes", 1],
};
const GENERIC_FINGERS: Record<string, Finger> = {
  thumb: "Thumb",
  index: "Index",
  middle: "Middle",
  mid: "Middle",
  ring: "Ring",
  pinky: "Little",
  pinkie: "Little",
  little: "Little",
};
const GENERIC_SEGMENT_WORDS: readonly ThumbWord[] = [
  "metacarpal",
  "proximal",
  "intermediate",
  "distal",
];

/** Lower-case words of a name: separators, camelCase and letter/digit boundaries split it. */
export function nameWords(name: string): string[] {
  return name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/([A-Za-z])(\d)/g, "$1 $2")
    .replace(/(\d)([A-Za-z])/g, "$1 $2")
    .split(/[\s_.-]+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
}

function genericFinger(side: Side, phrase: string, at: number | null): BoneCandidate | null {
  // "HandIndex1", "IndexFinger1", "Finger_Index_1", "ThumbProximal".
  let core = phrase
    .replace(/^hand/, "")
    .replace(/^fingers?/, "")
    .replace(/fingers?$/, "");
  let word: ThumbWord | null = null;
  for (const segment of GENERIC_SEGMENT_WORDS) {
    if (core.endsWith(segment) && core.length > segment.length) {
      word = segment;
      core = core.slice(0, -segment.length);
      break;
    }
  }
  const finger = GENERIC_FINGERS[core];
  if (!finger || (word === null) === (at === null)) return null;
  if (at !== null) return { kind: "digit", side, finger, at };
  if (finger === "Thumb") return { kind: "thumb-word", side, word: word as ThumbWord };
  const segment = FINGER_SEGMENTS.find((s) => s.toLowerCase() === word);
  return segment ? bone(sided(side, `${finger}${segment}`)) : null;
}

const generic: BoneNameConvention = {
  id: "generic",
  read(name) {
    const words = nameWords(name);
    if (!words.length || words.length > 6 || words.some((w) => !/^[a-z0-9]+$/.test(w))) return null;
    const sideAt = words.flatMap((w, i) => (SIDES[w] ? [i] : []));
    if (sideAt.length > 1) return null;
    const side = sideAt.length ? SIDES[words[sideAt[0]]] : null;
    const rest = sideAt.length ? words.filter((_, i) => i !== sideAt[0]) : words;
    const at = rest.length > 1 && /^\d+$/.test(rest[rest.length - 1]) ? Number(rest.pop()) : null;
    if (!rest.length || rest.some((w) => /\d/.test(w))) return null;
    const phrase = rest.join("");
    if (!side) {
      const chain = GENERIC_CHAINS[phrase];
      if (chain) return { kind: "chain", chain, at: at ?? 0, rank: 1 };
      return at === null ? (GENERIC_CENTER[phrase] ?? null) : null;
    }
    if (phrase === "leg") return at === null ? { kind: "leg", side } : null;
    const limb = GENERIC_LIMBS[phrase];
    if (limb) {
      if (at === null) return bone(sided(side, limb[0]), limb[1]);
      // Numbered toes ("Toe0", "toe_01"): the first link only.
      return limb[0] === "Toes" && at <= 1 ? bone(sided(side, "Toes"), limb[1] + at) : null;
    }
    return genericFinger(side, phrase, at);
  },
};

/**
 * Conventions in the order they are tried; the first that names every required bone wins. Specific
 * patterns come first, so the generic reading never overrides them (e.g. `spine_01…05` as one chain).
 */
export const BONE_NAME_CONVENTIONS: readonly BoneNameConvention[] = [
  mixamo,
  snakeCase,
  bipPrefix,
  deformPrefix,
  jBipPrefix,
  ccBasePrefix,
  bendTwist,
  japanese,
  generic,
];
