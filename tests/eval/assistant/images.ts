import { readFileSync } from "node:fs";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";

import { PROJECT_ROOT } from "./corpus";

/**
 * Photos for the assistant eval: `drawing:t-pose` is a stick figure drawn here from the mock
 * provider's T-pose keypoints, `file:<path>` an existing PNG or JPEG in the repository (app
 * renders). Never a photo of a real person.
 */

export interface EvalImage {
  /** `data:image/png;base64,…` or `data:image/jpeg;base64,…`, as the editor sends it. */
  dataUrl: string;
  width: number;
  height: number;
  /** Decoded size in bytes. */
  bytes: number;
}

const T_POSE_FILE = path.join(PROJECT_ROOT, "tests", "e2e", "mock-llm", "t-pose.json");

/** Limbs of the stick figure, as pairs of keypoint names (0–1000 image coordinates). */
const LIMBS: readonly [string, string][] = [
  ["leftShoulder", "rightShoulder"],
  ["leftShoulder", "leftElbow"],
  ["leftElbow", "leftWrist"],
  ["leftWrist", "leftIndex"],
  ["rightShoulder", "rightElbow"],
  ["rightElbow", "rightWrist"],
  ["rightWrist", "rightIndex"],
  ["leftShoulder", "leftHip"],
  ["rightShoulder", "rightHip"],
  ["leftHip", "rightHip"],
  ["leftHip", "leftKnee"],
  ["leftKnee", "leftAnkle"],
  ["leftAnkle", "leftToe"],
  ["rightHip", "rightKnee"],
  ["rightKnee", "rightAnkle"],
  ["rightAnkle", "rightToe"],
];

const PAPER = [244, 241, 234] as const;
const INK = [46, 46, 52] as const;

export function loadImageFixture(ref: string): EvalImage {
  if (ref === "drawing:t-pose") return stickFigure();
  if (ref.startsWith("file:")) return fileImage(path.join(PROJECT_ROOT, ref.slice("file:".length)));
  throw new Error(`Unknown image fixture "${ref}"`);
}

/** A dark stick figure in a T-pose on light paper (PNG, `size` × `size`). */
export function stickFigure(size = 600): EvalImage {
  const points = JSON.parse(readFileSync(T_POSE_FILE, "utf8")) as Record<string, [number, number]>;
  const at = (name: string): [number, number] => {
    const point = points[name];
    if (!point) throw new Error(`${T_POSE_FILE} has no keypoint "${name}"`);
    return [(point[0] * size) / 1000, (point[1] * size) / 1000];
  };
  const pixels = Buffer.alloc(size * size * 3);
  for (let i = 0; i < pixels.length; i += 3) pixels.set(PAPER, i);
  const stroke = size / 120;
  const [noseX, noseY] = at("nose");
  const headRadius = (Math.abs(at("leftEar")[0] - at("rightEar")[0]) / 2) * 1.35;
  const [leftShoulderX, shoulderY] = at("leftShoulder");
  const neckX = (leftShoulderX + at("rightShoulder")[0]) / 2;
  const segments: [number, number, number, number][] = LIMBS.map(([from, to]) => [
    ...at(from),
    ...at(to),
  ]);
  segments.push([neckX, shoulderY, noseX, noseY + headRadius * 0.8]);

  const paint = (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    inside: (x: number, y: number) => boolean,
  ) => {
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(size - 1, Math.ceil(y1)); y += 1) {
      for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(size - 1, Math.ceil(x1)); x += 1) {
        if (inside(x + 0.5, y + 0.5)) pixels.set(INK, (y * size + x) * 3);
      }
    }
  };
  for (const [ax, ay, bx, by] of segments) {
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSquared = dx * dx + dy * dy || 1;
    paint(
      Math.min(ax, bx) - stroke,
      Math.min(ay, by) - stroke,
      Math.max(ax, bx) + stroke,
      Math.max(ay, by) + stroke,
      (x, y) => {
        const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / lengthSquared));
        return Math.hypot(x - (ax + t * dx), y - (ay + t * dy)) <= stroke;
      },
    );
  }
  paint(
    noseX - headRadius,
    noseY - headRadius,
    noseX + headRadius,
    noseY + headRadius,
    (x, y) => Math.hypot(x - noseX, y - noseY) <= headRadius,
  );

  const png = encodePng(size, size, pixels);
  return {
    dataUrl: `data:image/png;base64,${png.toString("base64")}`,
    width: size,
    height: size,
    bytes: png.length,
  };
}

/** 8-bit RGB PNG (no filtering) from `width × height × 3` bytes. */
function encodePng(width: number, height: number, rgb: Buffer): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1)
    rgb.copy(rows, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A PNG or JPEG file with its pixel size read from the header. */
function fileImage(file: string): EvalImage {
  const bytes = readFileSync(file);
  const size = pngSize(bytes) ?? jpegSize(bytes);
  if (!size) throw new Error(`${file} is not a PNG or JPEG image`);
  const type = pngSize(bytes) ? "image/png" : "image/jpeg";
  return {
    dataUrl: `data:${type};base64,${bytes.toString("base64")}`,
    ...size,
    bytes: bytes.length,
  };
}

function pngSize(bytes: Buffer): { width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || signature.some((value, index) => bytes[index] !== value)) return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function jpegSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1] ?? 0;
    const length = bytes.readUInt16BE(offset + 2);
    // Start-of-frame markers (C0–CF without C4 DHT, C8 JPG and CC DAC) hold the size.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
    }
    offset += 2 + length;
  }
  return null;
}
