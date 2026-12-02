import { describe, expect, it } from "vitest";

import { type BoneNameConventionId, mapHumanoidByNames, recognizeHumanoidNames } from "./name-map";
import { NO_SKELETON_MESSAGE, incompleteVrmMessage, unrecognisedRigMessage } from "./rig-messages";
import { type ModelHumanBoneName, REQUIRED_MODEL_BONES } from "./rig-source";
import { type FixtureNaming, createHumanoidFixture } from "./testing/humanoid-fixture";

/** A skeleton as [expected bone or null (must stay unmapped), node name] in depth-first order. */
type Skeleton = [ModelHumanBoneName | null, string][];

function expectSkeleton(skeleton: Skeleton, convention: BoneNameConventionId): void {
  const expected: Partial<Record<ModelHumanBoneName, number>> = {};
  skeleton.forEach(([bone], index) => {
    if (bone) expected[bone] = index;
  });
  expect(recognizeHumanoidNames(skeleton.map(([, name]) => name))).toEqual({
    bones: expected,
    convention,
  });
}

describe("humanoid bone names by convention", () => {
  it("Mixamo-style names with exporter suffixes and helper nodes", () => {
    expectSkeleton(
      [
        [null, "Armature"],
        ["hips", "mixamorig:Hips_01"],
        ["spine", "mixamorig:Spine_02"],
        ["chest", "mixamorig:Spine1_03"],
        ["upperChest", "mixamorig:Spine2_04"],
        ["neck", "mixamorig:Neck_05"],
        ["head", "mixamorig:Head_06"],
        [null, "mixamorig:HeadTop_End_07"],
        ["leftShoulder", "mixamorig:LeftShoulder.001"],
        ["leftUpperArm", "mixamorig:LeftArm_09"],
        ["leftLowerArm", "mixamorig:LeftForeArm_010"],
        ["leftHand", "mixamorig:LeftHand_011"],
        ["leftThumbMetacarpal", "mixamorig:LeftHandThumb1_012"],
        ["leftIndexDistal", "mixamorig:LeftHandIndex3_015"],
        [null, "mixamorig:LeftHandIndex4_016"],
        ["rightShoulder", "Armature|mixamorig:RightShoulder"],
        ["rightUpperArm", "RightArm"],
        ["rightLowerArm", "RightForeArm"],
        ["rightHand", "RightHand"],
        [null, "mixamorig:LeftUpLeg_$AssimpFbx$_Rotation"],
        ["leftUpperLeg", "mixamorig:LeftUpLeg"],
        ["leftLowerLeg", "mixamorig:LeftLeg"],
        ["leftFoot", "mixamorig:LeftFoot"],
        ["leftToes", "mixamorig:LeftToeBase"],
        ["rightUpperLeg", "mixamorig:RightUpLeg"],
        ["rightLowerLeg", "mixamorig:RightLeg"],
        ["rightFoot", "mixamorig:RightFoot"],
      ],
      "mixamo",
    );
  });

  it("snake_case names with _l/_r: spine_01…05 is one chain, twist and IK bones are skipped", () => {
    expectSkeleton(
      [
        [null, "root"],
        ["hips", "pelvis"],
        ["spine", "spine_01"],
        [null, "spine_02"],
        ["chest", "spine_03"],
        [null, "spine_04"],
        ["upperChest", "spine_05"],
        ["neck", "neck_01"],
        [null, "neck_02"],
        ["head", "head"],
        ["leftShoulder", "clavicle_l"],
        ["leftUpperArm", "upperarm_l"],
        [null, "upperarm_twist_01_l"],
        ["leftLowerArm", "lowerarm_l"],
        [null, "lowerarm_twist_01_l"],
        ["leftHand", "hand_l"],
        ["leftThumbMetacarpal", "thumb_01_l"],
        ["leftThumbDistal", "thumb_03_l"],
        [null, "index_metacarpal_l"],
        ["leftIndexProximal", "index_01_l"],
        ["leftLittleIntermediate", "pinky_02_l"],
        ["rightShoulder", "clavicle_r"],
        ["rightUpperArm", "upperarm_r"],
        ["rightLowerArm", "lowerarm_r"],
        ["rightHand", "hand_r"],
        ["leftUpperLeg", "thigh_l"],
        [null, "thigh_twist_01_l"],
        ["leftLowerLeg", "calf_l"],
        ["leftFoot", "foot_l"],
        ["leftToes", "ball_l"],
        ["rightUpperLeg", "thigh_r"],
        ["rightLowerLeg", "calf_r"],
        ["rightFoot", "foot_r"],
        [null, "ik_foot_root"],
        [null, "ik_foot_l"],
        [null, "ik_hand_l"],
      ],
      "snake-case",
    );
  });

  it("a numbered Bip prefix: Finger0 is the thumb, Nub and twist nodes are skipped", () => {
    expectSkeleton(
      [
        [null, "Bip001"],
        ["hips", "Bip001 Pelvis"],
        ["spine", "Bip001 Spine"],
        ["chest", "Bip001 Spine1"],
        ["upperChest", "Bip001 Spine2"],
        ["neck", "Bip001 Neck"],
        ["head", "Bip001 Head"],
        [null, "Bip001 HeadNub"],
        ["leftShoulder", "Bip001 L Clavicle"],
        ["leftUpperArm", "Bip001 L UpperArm"],
        [null, "Bip001 LUpArmTwist"],
        ["leftLowerArm", "Bip001 L Forearm"],
        [null, "Bip001 L ForeTwist"],
        ["leftHand", "Bip001 L Hand"],
        ["leftThumbMetacarpal", "Bip001 L Finger0"],
        ["leftThumbProximal", "Bip001 L Finger01"],
        [null, "Bip001 L Finger0Nub"],
        ["leftIndexProximal", "Bip001 L Finger1"],
        ["leftLittleDistal", "Bip001 L Finger42"],
        ["rightShoulder", "Bip001 R Clavicle"],
        ["rightUpperArm", "Bip001 R UpperArm"],
        ["rightLowerArm", "Bip001 R Forearm"],
        ["rightHand", "Bip001 R Hand"],
        ["leftUpperLeg", "Bip001 L Thigh"],
        ["leftLowerLeg", "Bip001 L Calf"],
        ["leftFoot", "Bip001 L Foot"],
        ["leftToes", "Bip001 L Toe0"],
        [null, "Bip001 L Toe0Nub"],
        ["rightUpperLeg", "Bip001 R Thigh"],
        ["rightLowerLeg", "Bip001 R Calf"],
        ["rightFoot", "Bip001 R Foot"],
        [null, "Bip001 Footsteps"],
      ],
      "bip-prefix",
    );
  });

  it("deform-bone prefix: DEF-spine.00N is numbered from the hips; controls, ORG/MCH and .L.001 segments are skipped", () => {
    expectSkeleton(
      [
        [null, "root"],
        [null, "torso"],
        [null, "hips"],
        [null, "chest"],
        [null, "shoulder.L"],
        [null, "upper_arm_fk.L"],
        [null, "hand_ik.L"],
        [null, "MCH-upper_arm_ik.L"],
        [null, "ORG-upper_arm.L"],
        ["hips", "DEF-spine"],
        ["spine", "DEF-spine.001"],
        ["chest", "DEF-spine.002"],
        ["upperChest", "DEF-spine.003"],
        ["neck", "DEF-spine.004"],
        [null, "DEF-spine.005"],
        ["head", "DEF-spine.006"],
        [null, "DEF-pelvis.L"],
        ["leftShoulder", "DEF-shoulder.L"],
        ["leftUpperArm", "DEF-upper_arm.L"],
        [null, "DEF-upper_arm.L.001"],
        ["leftLowerArm", "DEF-forearm.L"],
        [null, "DEF-forearm.L.001"],
        ["leftHand", "DEF-hand.L"],
        [null, "DEF-palm.01.L"],
        ["leftThumbMetacarpal", "DEF-thumb.01.L"],
        ["leftIndexProximal", "DEF-f_index.01.L"],
        ["leftLittleDistal", "DEF-f_pinky.03.L"],
        ["rightShoulder", "DEF-shoulder.R"],
        ["rightUpperArm", "DEF-upper_arm.R"],
        ["rightLowerArm", "DEF-forearm.R"],
        ["rightHand", "DEF-hand.R"],
        ["leftUpperLeg", "DEF-thigh.L"],
        [null, "DEF-thigh.L.001"],
        ["leftLowerLeg", "DEF-shin.L"],
        ["leftFoot", "DEF-foot.L"],
        ["leftToes", "DEF-toe.L"],
        ["rightUpperLeg", "DEF-thigh.R"],
        ["rightLowerLeg", "DEF-shin.R"],
        ["rightFoot", "DEF-foot.R"],
      ],
      "deform-prefix",
    );
  });

  it("J_Bip prefix (C/L/R)", () => {
    expectSkeleton(
      [
        [null, "Root"],
        ["hips", "J_Bip_C_Hips"],
        ["spine", "J_Bip_C_Spine"],
        ["chest", "J_Bip_C_Chest"],
        ["upperChest", "J_Bip_C_UpperChest"],
        ["neck", "J_Bip_C_Neck"],
        ["head", "J_Bip_C_Head"],
        [null, "J_Adj_L_FaceEye"],
        [null, "J_Sec_Hair1_01"],
        ["leftShoulder", "J_Bip_L_Shoulder"],
        ["leftUpperArm", "J_Bip_L_UpperArm"],
        ["leftLowerArm", "J_Bip_L_LowerArm"],
        ["leftHand", "J_Bip_L_Hand"],
        ["leftThumbMetacarpal", "J_Bip_L_Thumb1"],
        ["leftLittleProximal", "J_Bip_L_Little1"],
        ["rightShoulder", "J_Bip_R_Shoulder"],
        ["rightUpperArm", "J_Bip_R_UpperArm"],
        ["rightLowerArm", "J_Bip_R_LowerArm"],
        ["rightHand", "J_Bip_R_Hand"],
        ["leftUpperLeg", "J_Bip_L_UpperLeg"],
        ["leftLowerLeg", "J_Bip_L_LowerLeg"],
        ["leftFoot", "J_Bip_L_Foot"],
        ["leftToes", "J_Bip_L_ToeBase"],
        ["rightUpperLeg", "J_Bip_R_UpperLeg"],
        ["rightLowerLeg", "J_Bip_R_LowerLeg"],
        ["rightFoot", "J_Bip_R_Foot"],
      ],
      "j-bip-prefix",
    );
  });

  it("CC_Base prefix: Hip/Waist/Spine01/Spine02/NeckTwist01; twist and share bones are skipped", () => {
    expectSkeleton(
      [
        [null, "CC_Base_BoneRoot"],
        ["hips", "CC_Base_Hip"],
        [null, "CC_Base_Pelvis"],
        ["leftUpperLeg", "CC_Base_L_Thigh"],
        [null, "CC_Base_L_ThighTwist01"],
        ["leftLowerLeg", "CC_Base_L_Calf"],
        ["leftFoot", "CC_Base_L_Foot"],
        ["leftToes", "CC_Base_L_ToeBase"],
        [null, "CC_Base_L_BigToe1"],
        ["rightUpperLeg", "CC_Base_R_Thigh"],
        ["rightLowerLeg", "CC_Base_R_Calf"],
        ["rightFoot", "CC_Base_R_Foot"],
        ["spine", "CC_Base_Waist"],
        ["chest", "CC_Base_Spine01"],
        ["upperChest", "CC_Base_Spine02"],
        ["neck", "CC_Base_NeckTwist01"],
        [null, "CC_Base_NeckTwist02"],
        ["head", "CC_Base_Head"],
        ["leftShoulder", "CC_Base_L_Clavicle"],
        ["leftUpperArm", "CC_Base_L_Upperarm"],
        [null, "CC_Base_L_UpperarmTwist01"],
        ["leftLowerArm", "CC_Base_L_Forearm"],
        [null, "CC_Base_L_ElbowShareBone"],
        ["leftHand", "CC_Base_L_Hand"],
        ["leftThumbMetacarpal", "CC_Base_L_Thumb1"],
        ["leftMiddleProximal", "CC_Base_L_Mid1"],
        ["leftLittleDistal", "CC_Base_L_Pinky3"],
        ["rightShoulder", "CC_Base_R_Clavicle"],
        ["rightUpperArm", "CC_Base_R_Upperarm"],
        ["rightLowerArm", "CC_Base_R_Forearm"],
        ["rightHand", "CC_Base_R_Hand"],
      ],
      "cc-base-prefix",
    );
  });

  it("Bend/Twist pairs with a side letter before a capital", () => {
    expectSkeleton(
      [
        ["hips", "hip"],
        [null, "pelvis"],
        ["leftUpperLeg", "lThighBend"],
        [null, "lThighTwist"],
        ["leftLowerLeg", "lShin"],
        ["leftFoot", "lFoot"],
        [null, "lMetatarsals"],
        ["leftToes", "lToe"],
        ["rightUpperLeg", "rThighBend"],
        ["rightLowerLeg", "rShin"],
        ["rightFoot", "rFoot"],
        ["spine", "abdomenLower"],
        [null, "abdomenUpper"],
        ["chest", "chestLower"],
        ["upperChest", "chestUpper"],
        ["leftShoulder", "lCollar"],
        ["leftUpperArm", "lShldrBend"],
        [null, "lShldrTwist"],
        ["leftLowerArm", "lForearmBend"],
        [null, "lForearmTwist"],
        ["leftHand", "lHand"],
        ["leftThumbMetacarpal", "lThumb1"],
        [null, "lCarpal1"],
        ["leftIndexProximal", "lIndex1"],
        ["leftMiddleIntermediate", "lMid2"],
        ["rightShoulder", "rCollar"],
        ["rightUpperArm", "rShldrBend"],
        ["rightLowerArm", "rForearmBend"],
        ["rightHand", "rHand"],
        ["neck", "neckLower"],
        [null, "neckUpper"],
        ["head", "head"],
        [null, "lEye"],
      ],
      "bend-twist",
    );
  });

  it("Japanese names: 下半身 is the hips, 足 the upper leg; deform (D/EX) bones beat the plain ones; IK and twist bones are skipped", () => {
    expectSkeleton(
      [
        [null, "全ての親"],
        [null, "センター"],
        [null, "グルーブ"],
        [null, "腰"],
        ["spine", "上半身"],
        ["chest", "上半身2"],
        ["neck", "首"],
        ["head", "頭"],
        [null, "両目"],
        ["leftShoulder", "左肩"],
        [null, "左肩P"],
        ["leftUpperArm", "左腕"],
        [null, "左腕捩"],
        ["leftLowerArm", "左ひじ"],
        ["leftHand", "左手首"],
        [null, "左手捩"],
        ["leftThumbMetacarpal", "左親指０"],
        ["leftThumbProximal", "左親指１"],
        ["leftThumbDistal", "左親指２"],
        ["leftIndexProximal", "左人指１"],
        ["leftRingIntermediate", "左薬指２"],
        [null, "左人指先"],
        ["rightShoulder", "右肩"],
        ["rightUpperArm", "右腕"],
        ["rightLowerArm", "右ひじ"],
        ["rightHand", "右手首"],
        ["hips", "下半身"],
        [null, "左足"],
        [null, "左ひざ"],
        [null, "左足首"],
        [null, "左つま先"],
        ["leftUpperLeg", "左足D"],
        ["leftLowerLeg", "左ひざD"],
        ["leftFoot", "左足首D"],
        ["leftToes", "左足先EX"],
        [null, "左足ＩＫ"],
        [null, "左つま先ＩＫ"],
        ["rightUpperLeg", "右足"],
        ["rightLowerLeg", "右ひざ"],
        ["rightFoot", "右足首"],
        ["rightToes", "右つま先"],
      ],
      "japanese",
    );
  });

  it("generic names with any side marker (.L, R_, _l, Left …, l before a capital)", () => {
    expectSkeleton(
      [
        [null, "Root"],
        ["hips", "Hips"],
        ["spine", "Spine"],
        ["chest", "Chest"],
        ["neck", "Neck"],
        ["head", "Head"],
        [null, "Head_end"],
        ["leftShoulder", "Clavicle.L"],
        ["leftUpperArm", "UpperArm.L"],
        [null, "Arm_Twist.L"],
        ["leftLowerArm", "Forearm.L"],
        ["leftHand", "Hand.L"],
        [null, "Hand_IK.L"],
        ["leftThumbMetacarpal", "Thumb1.L"],
        ["leftThumbProximal", "Thumb2.L"],
        ["leftIndexProximal", "IndexFinger1.L"],
        ["rightShoulder", "R_Clavicle"],
        ["rightUpperArm", "R_UpperArm"],
        ["rightLowerArm", "R_Forearm"],
        ["rightHand", "rHand"],
        ["rightThumbMetacarpal", "R_Thumb_0"],
        ["rightThumbProximal", "R_Thumb_1"],
        ["rightThumbDistal", "R_Thumb_2"],
        ["leftUpperLeg", "Left Thigh"],
        ["leftLowerLeg", "Left Shin"],
        ["leftFoot", "Left Foot"],
        ["leftToes", "Left Toes"],
        ["rightUpperLeg", "Leg_R"],
        ["rightLowerLeg", "Shin_R"],
        ["rightFoot", "foot_r"],
        [null, "Eye.L"],
        [null, "Body"],
      ],
      "generic",
    );
  });

  it("VRM humanoid bone names used as node names, with either thumb numbering", () => {
    const names = [
      "hips",
      "spine",
      "chest",
      "upperChest",
      "neck",
      "head",
      "leftUpperArm",
      "leftLowerArm",
      "leftHand",
      "rightUpperArm",
      "rightLowerArm",
      "rightHand",
      "leftUpperLeg",
      "leftLowerLeg",
      "leftFoot",
      "rightUpperLeg",
      "rightLowerLeg",
      "rightFoot",
      "leftThumbProximal",
      "leftThumbIntermediate",
      "leftThumbDistal",
      "rightThumbMetacarpal",
      "rightThumbProximal",
      "rightThumbDistal",
    ];
    const { bones, convention } = recognizeHumanoidNames(names);
    expect(convention).toBe("generic");
    expect(Object.keys(bones)).toHaveLength(24);
    expect(bones).toMatchObject({
      upperChest: 3,
      leftUpperArm: 6,
      leftThumbMetacarpal: 18,
      leftThumbProximal: 19,
      leftThumbDistal: 20,
    });
    expect(bones).toMatchObject({
      rightThumbMetacarpal: 21,
      rightThumbProximal: 22,
      rightThumbDistal: 23,
    });
  });
});

describe("ambiguous names and chains", () => {
  it("'Leg' is the lower leg only next to an explicit upper leg; 足 is the upper leg", () => {
    expect(mapHumanoidByNames(["UpLeg_L", "Leg_L"])).toEqual({ leftUpperLeg: 0, leftLowerLeg: 1 });
    expect(mapHumanoidByNames(["Leg_L", "Shin_L"])).toEqual({ leftUpperLeg: 0, leftLowerLeg: 1 });
    expect(mapHumanoidByNames(["LeftUpLeg", "LeftLeg"])).toEqual({
      leftUpperLeg: 0,
      leftLowerLeg: 1,
    });
    expect(mapHumanoidByNames(["左足", "左ひざ"])).toEqual({ leftUpperLeg: 0, leftLowerLeg: 1 });
  });

  it("spreads numbered spines over spine, chest and upper chest", () => {
    expect(mapHumanoidByNames(["spine_01", "spine_02", "spine_03"])).toEqual({
      spine: 0,
      chest: 1,
      upperChest: 2,
    });
    expect(
      mapHumanoidByNames(["Bip01 Spine", "Bip01 Spine1", "Bip01 Spine2", "Bip01 Spine3"]),
    ).toEqual({ spine: 0, chest: 2, upperChest: 3 });
    expect(mapHumanoidByNames(["spine1", "spine2", "spine3", "spine4", "neck1", "neck2"])).toEqual({
      spine: 0,
      chest: 2,
      upperChest: 3,
      neck: 4,
    });
    // A shorter deform chain ends with one neck link and the head.
    expect(
      mapHumanoidByNames([
        "DEF-spine",
        "DEF-spine.001",
        "DEF-spine.002",
        "DEF-spine.003",
        "DEF-spine.004",
      ]),
    ).toEqual({
      hips: 0,
      spine: 1,
      chest: 2,
      neck: 3,
      head: 4,
    });
  });

  it("numbers thumbs from 0 or 1 per side", () => {
    expect(mapHumanoidByNames(["左親指１", "左親指２"])).toEqual({
      leftThumbMetacarpal: 0,
      leftThumbProximal: 1,
    });
    expect(mapHumanoidByNames(["Thumb_0_L", "Thumb_1_L", "Thumb_2_L"])).toEqual({
      leftThumbMetacarpal: 0,
      leftThumbProximal: 1,
      leftThumbDistal: 2,
    });
  });

  it("keeps the first node for a bone, but prefers skin joints over other nodes", () => {
    expect(mapHumanoidByNames(["Bip001 Head", "Bip002 Head"])).toEqual({ head: 0 });
    expect(mapHumanoidByNames(["Head", "mixamorig:Head"], { joints: new Set([1]) })).toEqual({
      head: 1,
    });
  });

  it("never maps helper, twist, IK or control nodes", () => {
    for (const name of [
      "ik_hand_gun",
      "IK_Foot_L",
      "MCH-forearm_ik.L",
      "ORG-hand.L",
      "CTRL_Hand_L",
      "Hand_L_CTRL",
      "upperarm_twist_02_r",
      "LeftArmRoll",
      "DEF-shin.R.001",
      "mixamorig:Hips_$AssimpFbx$_Translation",
      "右足ＩＫ",
      "右腕捩1",
      "Bip001 R UpperArmTwist",
      "CC_Base_R_ForearmTwist02",
      "rShldrTwist",
      "zz_bone_q_Hips",
    ]) {
      expect(mapHumanoidByNames([name]), name).toEqual({});
    }
  });

  it.each<FixtureNaming>(["mixamo", "snake-case", "bip-prefix", "deform-prefix", "japanese"])(
    "reads every bone of a generated rig named in the %s convention",
    (naming) => {
      for (const uniqueSuffixes of [false, true]) {
        const fixture = createHumanoidFixture({ flavor: "mixamo", naming, uniqueSuffixes });
        expect(mapHumanoidByNames(fixture.nodes.map((n) => n.name))).toEqual(fixture.humanoid);
      }
    },
  );

  it("recognises nothing in a rig with numbered bone names", () => {
    const fixture = createHumanoidFixture({ flavor: "mixamo", naming: "numbered" });
    expect(recognizeHumanoidNames(fixture.nodes.map((n) => n.name))).toEqual({
      bones: {},
      convention: null,
    });
  });
});

describe("unposable model copy", () => {
  const PRODUCT_NAMES =
    /mixamo|unreal|unity|blender|rigify|maya|3ds|biped|daz|genesis|vroid|reallusion|character creator|mmd/i;

  it("explains a missing skeleton", () => {
    expect(NO_SKELETON_MESSAGE).toMatch(/no skeleton, so it can't be posed/);
    expect(NO_SKELETON_MESSAGE).toMatch(/3D modelling tool.*VRM/);
  });

  it("names the bone count, examples and the missing bones", () => {
    const names = Array.from({ length: 12 }, (_, i) => `Bone_${String(i + 1).padStart(3, "0")}`);
    const none = unrecognisedRigMessage({ boneCount: 12, names }, REQUIRED_MODEL_BONES);
    expect(none).toContain(
      "none of its 12 bones (for example Bone_001, Bone_002, Bone_003, Bone_004, Bone_005, Bone_006, Bone_007, Bone_008, …)",
    );
    expect(none).toContain("hips, spine, head, arms, hands, legs or feet");
    expect(none).toContain(
      "(Hips, Spine, Head, LeftArm, LeftForeArm, LeftHand, LeftUpLeg, LeftLeg, LeftFoot, …)",
    );
    const partial = unrecognisedRigMessage(
      { boneCount: 2, names: ["Pelvis\u0000Main", "x".repeat(40)] },
      ["leftHand", "rightHand"],
    );
    expect(partial).toContain(
      `recognised only 13 of the 15 humanoid bones it needs in this model's skeleton (2 bones, for example Pelvis Main, ${"x".repeat(31)}…)`,
    );
    expect(partial).toContain("Missing: left hand, right hand.");
    expect(incompleteVrmMessage(["head"])).toBe(
      "This VRM's humanoid bone mapping is incomplete (missing: head). Complete the mapping in a 3D modelling tool and export the VRM again.",
    );
    for (const message of [NO_SKELETON_MESSAGE, none, partial])
      expect(message).not.toMatch(PRODUCT_NAMES);
  });
});
