import { MAX_REFERENCE_BYTES, MAX_REFERENCE_EDGE, MAX_REFERENCE_SOURCE } from "./config.ts";
import type { ReferenceImage } from "./tools.ts";

const PIXEL_ART_EDGE = 256;
const ENLARGED_EDGE = 768;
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

export type ReferenceEncoding = { size: ReferenceSize; mediaType: "image/png" } | { size: ReferenceSize; mediaType: "image/jpeg"; quality: number };

export const referenceName = (source: string) => source.slice(0, MAX_REFERENCE_SOURCE) || "image";

export const REFUSED = {
  svg: (name: string) => `${name} is an SVG image. Use a PNG, JPEG, GIF or WebP instead.`,
  notAnImage: (name: string) => `${name} is not an image.`,
  unreadable: (name: string) => `${name} could not be read as an image.`,
};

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

export async function encodeToFit(name: string, w: number, h: number, encode: (encoding: ReferenceEncoding) => Promise<Uint8Array>): Promise<ReferenceImage> {
  const encodings: Array<ReferenceEncoding> = [
    { size: referenceSize(w, h), mediaType: "image/png" },
    ...JPEG_TRIES.map(([edge, quality]): ReferenceEncoding => ({ size: referenceSize(w, h, edge), mediaType: "image/jpeg", quality })),
  ];
  for (const encoding of encodings) {
    const bytes = await encode(encoding);
    if (bytes.length <= MAX_REFERENCE_BYTES) { return { source: name, w, h, scale: encoding.size.scale, mediaType: encoding.mediaType, data: base64(bytes) }; }
  }
  throw new Error(`${name} has too much detail to send, even shrunk to ${JPEG_TRIES.at(-1)?.[0]} pixels.`);
}

async function draw(bitmap: ImageBitmap, encoding: ReferenceEncoding): Promise<Uint8Array> {
  const { size } = encoding;
  const canvas = new OffscreenCanvas(size.w, size.h);
  const context = canvas.getContext("2d");
  if (!context) { throw new Error("This browser cannot prepare images."); }
  context.imageSmoothingEnabled = size.smooth;
  context.imageSmoothingQuality = "high";
  // JPEG has no transparency: what was clear comes out white instead of black.
  if (encoding.mediaType === "image/jpeg") {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, size.w, size.h);
  }
  context.drawImage(bitmap, 0, 0, size.w, size.h);
  const blob = await canvas.convertToBlob(encoding.mediaType === "image/jpeg" ? { type: encoding.mediaType, quality: encoding.quality } : { type: encoding.mediaType });
  return new Uint8Array(await blob.arrayBuffer());
}

/** `blob` as Claude is shown it: sized for reading, and small enough to send. Fails with a sentence that names `source`. */
export async function prepareReference(blob: Blob, source: string): Promise<ReferenceImage> {
  const name = referenceName(source);
  if (blob.type === "image/svg+xml") { throw new Error(REFUSED.svg(name)); }
  if (!blob.type.startsWith("image/")) { throw new Error(REFUSED.notAnImage(name)); }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new Error(REFUSED.unreadable(name));
  }
  try {
    return await encodeToFit(name, bitmap.width, bitmap.height, (encoding) => draw(bitmap, encoding));
  } finally {
    bitmap.close();
  }
}
