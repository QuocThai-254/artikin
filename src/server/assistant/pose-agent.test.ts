import { describe, expect, it, vi } from "vitest";

import type { AiModel } from "./config";
import { InvalidModelOutputError } from "./json";
import { MIN_POSE_KEYPOINTS, VisionOutputSchema, readPoseFromImage, toPoseReading } from "./pose-agent";

const IMAGE = { width: 1000, height: 500 };
const BODY = [
  { name: "leftShoulder", x: 600, y: 300, z: -50, confidence: 0.9 },
  { name: "rightShoulder", x: 400, y: 300, z: 40, confidence: 0.9 },
  { name: "leftHip", x: 560, y: 600, z: 0, confidence: 0.8 },
  { name: "rightHip", x: 440, y: 600, z: 0, confidence: 0.8 },
  { name: "leftKnee", x: 570, y: 800, z: 0, confidence: 0.7 },
];

const read = (output: unknown) => toPoseReading(VisionOutputSchema.parse(output), IMAGE);

describe("toPoseReading", () => {
  it("converts 0–1000 coordinates and depth to S2's DetectedPose", () => {
    const reading = read({
      found: true,
      keypoints: BODY,
      view: "front-left",
      leftHand: "fist",
      rightHand: "unknown",
      grounded: true,
      description: "Standing with the weight on the left leg.",
    });
    expect(reading.found).toBe(true);
    expect(reading.reply).toBe("Standing with the weight on the left leg.");
    expect(reading.pose).toEqual({
      version: 1,
      source: "llm",
      image: IMAGE,
      keypoints: {
        leftShoulder: { x: 0.6, y: 0.3, z: -0.05, confidence: 0.9 },
        rightShoulder: { x: 0.4, y: 0.3, z: 0.04, confidence: 0.9 },
        leftHip: { x: 0.56, y: 0.6, z: 0, confidence: 0.8 },
        rightHip: { x: 0.44, y: 0.6, z: 0, confidence: 0.8 },
        leftKnee: { x: 0.57, y: 0.8, z: 0, confidence: 0.7 },
      },
      view: "front-left",
      hands: { left: "fist" },
      grounded: true,
      description: "Standing with the weight on the left leg.",
    });
  });

  it("accepts fractions, object maps and { person } wrappers, keeping the most confident duplicate", () => {
    const fractions = read({ keypoints: BODY.map((point) => ({ ...point, x: point.x / 1000, y: point.y / 1000, z: 0 })) });
    expect(fractions.pose?.keypoints.leftShoulder).toMatchObject({ x: 0.6, y: 0.3 });

    const map = Object.fromEntries(BODY.map(({ name, ...point }) => [name, point]));
    expect(read({ person: { keypoints: map } }).pose?.keypoints.leftKnee).toMatchObject({ x: 0.57, y: 0.8 });

    const duplicate = read({ keypoints: [...BODY, { name: "leftKnee", x: 100, y: 100, z: 0, confidence: 0.2 }] });
    expect(duplicate.pose?.keypoints.leftKnee).toMatchObject({ x: 0.57 });
  });

  it("drops unknown or malformed keypoints and invalid labels with warnings", () => {
    const reading = read({
      keypoints: [...BODY, { name: "tail", x: 1, y: 2 }, { name: "nose", x: "left" }, { name: "rightKnee", x: 5000, y: 500 }],
      view: "sideways",
      leftHand: "jazz",
    });
    expect(reading.found).toBe(true);
    expect(Object.keys(reading.pose?.keypoints ?? {})).toHaveLength(BODY.length);
    expect(reading.pose?.view).toBeUndefined();
    expect(reading.pose?.hands).toBeUndefined();
    const warnings = reading.warnings.join("\n");
    expect(warnings).toContain('Unknown keypoint "tail" was dropped.');
    expect(warnings).toContain("A keypoint without valid coordinates was dropped.");
    expect(warnings).toContain("keypoints.rightKnee: Dropped: the point lies too far outside the image.");
    expect(warnings).toContain("view: Dropped: unknown view.");
  });

  it("reports no person for { person: null }, found: false or too few keypoints", () => {
    expect(read({ person: null })).toMatchObject({ found: false });
    expect(read({ found: false, keypoints: BODY, description: "A bowl of fruit." })).toMatchObject({
      found: false,
      reply: "A bowl of fruit.",
    });
    const tooFew = read({ found: true, keypoints: BODY.slice(0, MIN_POSE_KEYPOINTS - 1) });
    expect(tooFew.found).toBe(false);
    expect(tooFew).not.toHaveProperty("pose");
  });
});

describe("readPoseFromImage", () => {
  const CHAIN: AiModel[] = [
    { provider: { id: "custom", label: "Custom", baseUrl: "http://localhost:1/v1", apiKey: "k", headers: {} }, model: "eyes" },
  ];
  const REQUEST = { image: { dataUrl: "data:image/jpeg;base64,AAAA", ...IMAGE }, message: "", language: "vi" };

  function replies(...contents: string[]) {
    const bodies: Record<string, unknown>[] = [];
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return Response.json({ choices: [{ message: { content: contents.shift() ?? "" } }] });
    }) as unknown as typeof globalThis.fetch;
    return { fetch, bodies };
  }

  it("sends the image with the pose schema and retries invalid JSON once", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { fetch, bodies } = replies("I see a person!", JSON.stringify({ found: true, keypoints: BODY, description: "Đứng thẳng." }));
    const reading = await readPoseFromImage(CHAIN, REQUEST, { fetch });
    expect(reading).toMatchObject({ found: true, reply: "Đứng thẳng." });
    expect(bodies).toHaveLength(2);
    const body = bodies[0] as {
      response_format: { json_schema: { name: string } };
      messages: { role: string; content: unknown }[];
    };
    expect(body.response_format.json_schema.name).toBe("artikin_pose");
    expect(body.messages[1]?.content).toEqual([
      { type: "image_url", image_url: { url: REQUEST.image.dataUrl } },
      { type: "text", text: "Read the pose of the person in this image." },
    ]);
    expect(String(body.messages[0]?.content)).toContain('BCP-47 code "vi"');
  });

  it("gives up after a second invalid answer", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await expect(readPoseFromImage(CHAIN, REQUEST, replies("nope", "still nope"))).rejects.toBeInstanceOf(InvalidModelOutputError);
  });
});
