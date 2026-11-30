import { ASSISTANT_LIMITS, type AssistantImageInput } from "./contract";

/**
 * Browser side of the photo pipeline (PROJECT §16): the photo is decoded (respecting its EXIF
 * orientation), downscaled to at most 1280 px on the longest side and re-encoded as JPEG (≈ 0.85),
 * which drops EXIF/GPS metadata, before it is sent. The original file never leaves the browser.
 */

export const ASSISTANT_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
/** Larger files are refused before decoding (memory). */
export const MAX_SOURCE_IMAGE_BYTES = 25 * 1024 * 1024;

export class AssistantImageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AssistantImageError";
  }
}

/** The size to draw at: longest side at most `maxSide`, never upscaled. */
export function fitWithin(width: number, height: number, maxSide: number = ASSISTANT_LIMITS.uploadSide): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function readAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new AssistantImageError("The photo could not be read."));
    reader.readAsDataURL(blob);
  });
}

export async function prepareAssistantImage(file: Blob): Promise<AssistantImageInput> {
  if (!(ASSISTANT_IMAGE_TYPES as readonly string[]).includes(file.type)) {
    throw new AssistantImageError("Use a JPEG, PNG or WebP photo.");
  }
  if (file.size > MAX_SOURCE_IMAGE_BYTES) throw new AssistantImageError("This photo is too large (over 25 MB).");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new AssistantImageError("This photo could not be opened.");
  }
  try {
    const size = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext("2d");
    if (!context) throw new AssistantImageError("This photo could not be prepared.");
    // JPEG has no alpha: transparent areas become white instead of black.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", ASSISTANT_LIMITS.uploadQuality));
    if (!blob) throw new AssistantImageError("This photo could not be prepared.");
    return { dataUrl: await readAsDataUrl(blob), width: size.width, height: size.height };
  } finally {
    bitmap.close();
  }
}
