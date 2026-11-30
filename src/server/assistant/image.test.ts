import { describe, expect, it } from "vitest";

import { ASSISTANT_LIMITS } from "@/features/assistant/contract";

import { imageSizeOf, validateAssistantImage } from "./image";

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(parts.flatMap((part) => (typeof part === "string" ? [...part].map((char) => char.charCodeAt(0)) : part)));
const u32be = (value: number) => [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
const u16be = (value: number) => [(value >> 8) & 255, value & 255];
const u16le = (value: number) => [value & 255, (value >> 8) & 255];
const u24le = (value: number) => [value & 255, (value >> 8) & 255, (value >> 16) & 255];

function png(width: number, height: number): Uint8Array {
  return bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], u32be(13), "IHDR", u32be(width), u32be(height), [8, 6, 0, 0, 0], [0, 0, 0, 0]);
}

function jpeg(width: number, height: number, app1Bytes = 0): Uint8Array {
  const app1 = app1Bytes > 0 ? [0xff, 0xe1, ...u16be(app1Bytes + 2), ...new Array<number>(app1Bytes).fill(0)] : [];
  return bytes(
    [0xff, 0xd8],
    [0xff, 0xe0, ...u16be(16)],
    "JFIF\0",
    [1, 1, 0, 0, 1, 0, 1, 0, 0],
    app1,
    [0xff, 0xc4, ...u16be(4), 0, 0], // DHT before the frame header (not a size marker)
    [0xff, 0xc2, ...u16be(17), 8, ...u16be(height), ...u16be(width), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1],
  );
}

const webp = (chunk: string, payload: number[]) => bytes("RIFF", [0, 0, 0, 0], "WEBP", chunk, [0, 0, 0, 0], payload);
const vp8 = (width: number, height: number) => webp("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, ...u16le(width), ...u16le(height)]);
const vp8l = (width: number, height: number) => {
  const w = width - 1;
  const h = height - 1;
  return webp("VP8L", [0x2f, w & 0xff, ((w >> 8) & 0x3f) | ((h & 0x03) << 6), (h >> 2) & 0xff, (h >> 10) & 0x0f]);
};
const vp8x = (width: number, height: number) => webp("VP8X", [0, 0, 0, 0, ...u24le(width - 1), ...u24le(height - 1)]);

const dataUrl = (type: string, data: Uint8Array) => `data:image/${type};base64,${Buffer.from(data).toString("base64")}`;

describe("imageSizeOf", () => {
  it("reads PNG, JPEG (progressive, after metadata) and WebP (VP8, VP8L, VP8X) headers", () => {
    expect(imageSizeOf("png", png(1280, 720))).toEqual({ width: 1280, height: 720 });
    expect(imageSizeOf("jpeg", jpeg(800, 1200))).toEqual({ width: 800, height: 1200 });
    expect(imageSizeOf("jpeg", jpeg(640, 480, 60_000))).toEqual({ width: 640, height: 480 });
    expect(imageSizeOf("webp", vp8(1024, 768))).toEqual({ width: 1024, height: 768 });
    expect(imageSizeOf("webp", vp8l(333, 4000))).toEqual({ width: 333, height: 4000 });
    expect(imageSizeOf("webp", vp8x(2048, 1536))).toEqual({ width: 2048, height: 1536 });
  });

  it("rejects bytes that are not the declared type", () => {
    expect(imageSizeOf("jpeg", png(10, 10))).toBeNull();
    expect(imageSizeOf("png", jpeg(10, 10))).toBeNull();
    expect(imageSizeOf("webp", bytes("RIFF", [0, 0, 0, 0], "WAVE"))).toBeNull();
  });
});

describe("validateAssistantImage", () => {
  it("accepts a well-formed photo", () => {
    const image = validateAssistantImage({ dataUrl: dataUrl("png", png(1280, 960)), width: 1280, height: 960 });
    expect(image).toMatchObject({ type: "png", width: 1280, height: 960 });
  });

  it("rejects other formats, wrong signatures and size mismatches with 400", () => {
    const cases = [
      { dataUrl: dataUrl("gif", png(10, 10)), width: 10, height: 10 },
      { dataUrl: "data:image/png;base64,not base64!", width: 10, height: 10 },
      { dataUrl: dataUrl("jpeg", png(10, 10)), width: 10, height: 10 },
      { dataUrl: dataUrl("png", png(10, 10)), width: 11, height: 10 },
      { dataUrl: dataUrl("png", png(4096, 100)), width: 4096, height: 100 },
    ];
    for (const input of cases) {
      expect(() => validateAssistantImage(input)).toThrow(expect.objectContaining({ status: 400, code: "VALIDATION_ERROR" }));
    }
  });

  it("rejects photos over the decoded size limit with 413", () => {
    const big = new Uint8Array(ASSISTANT_LIMITS.imageBytes + 3);
    big.set(png(100, 100));
    expect(() => validateAssistantImage({ dataUrl: dataUrl("png", big), width: 100, height: 100 })).toThrow(
      expect.objectContaining({ status: 413, code: "PAYLOAD_TOO_LARGE" }),
    );
  });
});
