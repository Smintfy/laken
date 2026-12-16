// Reference images as Claude is shown them, made in the browser: from a file the user attaches,
// or from an image the server fetched for Claude's fetch_image tool.
import { IMAGE_SOURCE_HEADER, MAX_REFERENCE_BYTES, MAX_REFERENCE_EDGE, MAX_REFERENCE_SOURCE } from "./config.ts";
import type { ReferenceImage } from "./tools.ts";
import type { Pixels } from "./trace.ts";

/** An image with a long edge up to this is taken for pixel art, and enlarged with hard edges so Claude can read its pixels. */
const PIXEL_ART_EDGE = 256;
const ENLARGED_EDGE = 768;
/** For an image too large as a PNG: JPEG at these long edges and qualities, until one fits. */
const JPEG_TRIES = [[1024, 0.85], [768, 0.75], [512, 0.7]] as const;

export function base64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x80_00) { binary += String.fromCharCode(...bytes.subarray(i, i + 0x80_00)); }
  return btoa(binary);
}

/** The bytes `text` holds in base64. Throws for text that is not base64. */
export function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

export type ReferenceSize = { w: number; h: number; scale: number; smooth: boolean };

/** The size a `w` x `h` image is shown to Claude at, with its long edge within `edge`. Pixel art grows by a whole factor. */
export function referenceSize(w: number, h: number, edge = MAX_REFERENCE_EDGE): ReferenceSize {
  const long = Math.max(w, h);
  if (long <= PIXEL_ART_EDGE) {
    const scale = Math.max(1, Math.floor(Math.min(ENLARGED_EDGE, edge) / long));
    return { w: w * scale, h: h * scale, scale, smooth: false };
  }
  if (long <= edge) { return { w, h, scale: 1, smooth: false }; }
  const scale = edge / long;
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)), scale, smooth: true };
}

async function draw(bitmap: ImageBitmap, size: ReferenceSize, type: ReferenceImage["mediaType"], quality?: number): Promise<Blob> {
  const canvas = new OffscreenCanvas(size.w, size.h);
  const context = canvas.getContext("2d");
  if (!context) { throw new Error("This browser cannot prepare images."); }
  context.imageSmoothingEnabled = size.smooth;
  context.imageSmoothingQuality = "high";
  // JPEG has no transparency: what was clear comes out white instead of black.
  if (type === "image/jpeg") {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, size.w, size.h);
  }
  context.drawImage(bitmap, 0, 0, size.w, size.h);
  return canvas.convertToBlob({ type, quality });
}

/** `blob` as Claude is shown it: sized for reading, and small enough to send. Fails with a sentence that names `source`. */
export async function prepareReference(blob: Blob, source: string): Promise<ReferenceImage> {
  const name = source.slice(0, MAX_REFERENCE_SOURCE) || "image";
  if (blob.type === "image/svg+xml") { throw new Error(`${name} is an SVG image. Use a PNG, JPEG, GIF or WebP instead.`); }
  if (!blob.type.startsWith("image/")) { throw new Error(`${name} is not an image.`); }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new Error(`${name} could not be read as an image.`);
  }
  try {
    const { width: w, height: h } = bitmap;
    const tries: Array<{ size: ReferenceSize; mediaType: ReferenceImage["mediaType"]; quality?: number }> = [
      { size: referenceSize(w, h), mediaType: "image/png" },
      ...JPEG_TRIES.map(([edge, quality]) => ({ size: referenceSize(w, h, edge), mediaType: "image/jpeg" as const, quality })),
    ];
    for (const { size, mediaType, quality } of tries) {
      const encoded = await draw(bitmap, size, mediaType, quality);
      if (encoded.size <= MAX_REFERENCE_BYTES) {
        return { source: name, w, h, scale: size.scale, mediaType, data: base64(new Uint8Array(await encoded.arrayBuffer())) };
      }
    }
    throw new Error(`${name} has too much detail to send, even shrunk to ${JPEG_TRIES.at(-1)?.[0]} pixels.`);
  } finally {
    bitmap.close();
  }
}

async function errorText(response: Response): Promise<string> {
  const fallback = `The image could not be fetched (the server answered ${response.status}).`;
  try {
    const body: unknown = await response.json();
    return typeof body === "object" && body !== null && "error" in body && typeof body.error === "string" ? body.error : fallback;
  } catch {
    return fallback;
  }
}

/** The image at `url`, fetched through the studio's server. Fails with the server's sentence. */
export async function fetchReference(url: string): Promise<ReferenceImage> {
  const response = await fetch("/api/fetch-image", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url }) });
  if (!response.ok) { throw new Error(await errorText(response)); }
  return prepareReference(await response.blob(), response.headers.get(IMAGE_SOURCE_HEADER) ?? url);
}

/** The pixels of a reference image as Claude was shown it. */
export async function referencePixels(image: ReferenceImage): Promise<Pixels> {
  const bytes = Uint8Array.from(atob(image.data), (char) => char.charCodeAt(0));
  const bitmap = await createImageBitmap(new Blob([bytes], { type: image.mediaType }));
  try {
    const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d");
    if (!context) { throw new Error("This browser cannot read images."); }
    context.drawImage(bitmap, 0, 0);
    return { w: bitmap.width, h: bitmap.height, data: context.getImageData(0, 0, bitmap.width, bitmap.height).data };
  } finally {
    bitmap.close();
  }
}
