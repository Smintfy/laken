import sharp from "sharp";
import type { ImageAccess } from "./execute.ts";
import { FetchImageError, fetchPublicImage } from "./fetch-image.ts";
import { REFUSED, encodeToFit, fromBase64, referenceName } from "./reference.ts";
import type { ReferenceEncoding } from "./reference.ts";
import type { ReferenceImage } from "./tools.ts";
import type { Pixels } from "./trace.ts";

const READABLE = new Set(["png", "jpeg", "gif", "webp", "avif"]);

type Decoded = { data: Buffer; w: number; h: number };

async function decode(bytes: Uint8Array, name: string): Promise<Decoded> {
  let format: string | undefined;
  try {
    ({ format } = await sharp(bytes).metadata());
  } catch {
    throw new Error(REFUSED.unreadable(name));
  }
  if (format === "svg") { throw new Error(REFUSED.svg(name)); }
  if (format === undefined || !READABLE.has(format)) { throw new Error(REFUSED.notAnImage(name)); }
  try {
    const { data, info } = await sharp(bytes, { autoOrient: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { data, w: info.width, h: info.height };
  } catch {
    throw new Error(REFUSED.unreadable(name));
  }
}

function encode({ data, w, h }: Decoded, encoding: ReferenceEncoding): Promise<Buffer> {
  const { size } = encoding;
  const resized = sharp(data, { raw: { width: w, height: h, channels: 4 } })
    .resize(size.w, size.h, { fit: "fill", kernel: size.smooth ? "lanczos3" : "nearest" });
  // JPEG has no transparency: what was clear comes out white instead of black.
  return encoding.mediaType === "image/jpeg" ? resized.flatten({ background: "#ffffff" }).jpeg({ quality: Math.round(encoding.quality * 100) }).toBuffer() : resized.png().toBuffer();
}

export async function prepareReferenceBytes(bytes: Uint8Array, source: string): Promise<ReferenceImage> {
  const name = referenceName(source);
  const image = await decode(bytes, name);
  return encodeToFit(name, image.w, image.h, (encoding) => encode(image, encoding));
}

async function fetchReference(url: string): Promise<ReferenceImage> {
  let image: Awaited<ReturnType<typeof fetchPublicImage>>;
  try {
    image = await fetchPublicImage(url);
  } catch (error) {
    if (error instanceof FetchImageError) { throw new Error(error.message, { cause: error }); }
    // oxlint-disable-next-line no-console -- the server log keeps the whole error; Claude gets a sentence
    console.error("[fetch-image]", error);
    throw new Error("The image could not be fetched.", { cause: error });
  }
  return prepareReferenceBytes(image.bytes, image.url);
}

async function referencePixels(image: ReferenceImage): Promise<Pixels> {
  const { data, info } = await sharp(fromBase64(image.data)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) };
}

export const serverImages: ImageAccess = { fetch: fetchReference, pixels: referencePixels };
