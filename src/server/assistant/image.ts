import "server-only";

import { ASSISTANT_LIMITS, type AssistantImageInput } from "@/features/assistant/contract";

import { PayloadTooLargeError, ValidationError } from "../errors";

/**
 * Photo checks for the pose agent: a base64 data URL of a JPEG, PNG or WebP image whose bytes
 * start with the matching signature, at most 1.5 MB decoded, longest side at most 2048 px — the
 * size read from the image header must equal the declared one. Images are never stored.
 */

export type AssistantImageType = "jpeg" | "png" | "webp";

export interface ValidatedImage {
  dataUrl: string;
  type: AssistantImageType;
  width: number;
  height: number;
  bytes: number;
}

const DATA_URL = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

function invalid(message: string): ValidationError {
  return new ValidationError(message, [{ path: "image", message }]);
}

function u16be(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] ?? 0) << 8) | (bytes[offset + 1] ?? 0);
}

function u32be(bytes: Uint8Array, offset: number): number {
  return u16be(bytes, offset) * 65536 + u16be(bytes, offset + 2);
}

function u24le(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16);
}

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  return signature.every((byte, index) => bytes[offset + index] === byte);
}

/** Pixel size from the image header, or `null` when the bytes are not that image type. */
export function imageSizeOf(type: AssistantImageType, bytes: Uint8Array): { width: number; height: number } | null {
  if (type === "png") {
    if (!startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) || !startsWith(bytes, [0x49, 0x48, 0x44, 0x52], 12)) return null;
    return { width: u32be(bytes, 16), height: u32be(bytes, 20) };
  }
  if (type === "jpeg") {
    if (!startsWith(bytes, [0xff, 0xd8, 0xff])) return null;
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) return null;
      const marker = bytes[offset + 1] ?? 0;
      if (marker === 0xff) {
        offset += 1;
        continue;
      }
      const length = u16be(bytes, offset + 2);
      // Start-of-frame markers (baseline, progressive, …) carry the size; DHT/JPG/DAC don't.
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: u16be(bytes, offset + 7), height: u16be(bytes, offset + 5) };
      }
      if (length < 2) return null;
      offset += 2 + length;
    }
    return null;
  }
  // WebP: "RIFF" <size> "WEBP" then a VP8 / VP8L / VP8X chunk.
  if (!startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) || !startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return null;
  const chunk = String.fromCharCode(...bytes.subarray(12, 16));
  if (chunk === "VP8 ") {
    if (!startsWith(bytes, [0x9d, 0x01, 0x2a], 23)) return null;
    return { width: ((bytes[26] ?? 0) | ((bytes[27] ?? 0) << 8)) & 0x3fff, height: ((bytes[28] ?? 0) | ((bytes[29] ?? 0) << 8)) & 0x3fff };
  }
  if (chunk === "VP8L") {
    const b = (index: number) => bytes[21 + index] ?? 0;
    return { width: 1 + (b(0) | ((b(1) & 0x3f) << 8)), height: 1 + (((b(1) & 0xc0) >> 6) | (b(2) << 2) | ((b(3) & 0x0f) << 10)) };
  }
  if (chunk === "VP8X") return { width: 1 + u24le(bytes, 24), height: 1 + u24le(bytes, 27) };
  return null;
}

export function validateAssistantImage(input: AssistantImageInput): ValidatedImage {
  const match = DATA_URL.exec(input.dataUrl);
  const type = match?.[1] as AssistantImageType | undefined;
  const base64 = match?.[2];
  if (!type || !base64 || base64.length % 4 !== 0) {
    throw invalid("Send the photo as a JPEG, PNG or WebP image.");
  }
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  const bytes = (base64.length / 4) * 3 - padding;
  if (bytes > ASSISTANT_LIMITS.imageBytes) {
    throw new PayloadTooLargeError(
      `The photo is too large; the limit is ${Math.round(ASSISTANT_LIMITS.imageBytes / 1024)} KB.`,
      { field: "image", maxBytes: ASSISTANT_LIMITS.imageBytes, bytes },
    );
  }
  // At most 1.5 MB: decode it all (a JPEG's metadata may put the frame header far from the start).
  const size = imageSizeOf(type, new Uint8Array(Buffer.from(base64, "base64")));
  if (!size || size.width < 1 || size.height < 1) throw invalid("The photo could not be read.");
  if (Math.max(size.width, size.height) > ASSISTANT_LIMITS.imageSide) {
    throw invalid(`The photo is too big; its longest side may be at most ${ASSISTANT_LIMITS.imageSide} px.`);
  }
  if (size.width !== input.width || size.height !== input.height) {
    throw invalid("The photo's size does not match its contents.");
  }
  return { dataUrl: input.dataUrl, type, width: size.width, height: size.height, bytes };
}
