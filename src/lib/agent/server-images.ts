// Reference images as Claude is shown them, made on the server for a run the server holds: the
// same sizes and formats reference.ts makes in the browser, through sharp instead of a canvas.
// Server only.
import sharp from "sharp";
import { MAX_REFERENCE_BYTES, MAX_REFERENCE_SOURCE } from "./config.ts";
import type { ImageAccess } from "./execute.ts";
import { FetchImageError, fetchPublicImage } from "./fetch-image.ts";
import { base64, fromBase64, referenceSize } from "./reference.ts";
import type { ReferenceSize } from "./reference.ts";
import type { ReferenceImage } from "./tools.ts";
import type { Pixels } from "./trace.ts";

/** For an image too large as a PNG: JPEG at these long edges and qualities, until one fits. As reference.ts tries. */
const JPEG_TRIES = [[1024, 85], [768, 75], [512, 70]] as const;

/** The formats a browser reads too. An SVG is refused, as reference.ts refuses it. */
const READABLE = new Set(["png", "jpeg", "gif", "webp", "avif"]);

type Decoded = { data: Buffer; w: number; h: number };

/** `bytes` as straight RGBA, turned the way its EXIF says, first frame only. Fails with a sentence that names `name`. */
async function decode(bytes: Uint8Array, name: string): Promise<Decoded> {
  let format: string | undefined;
  try {
    ({ format } = await sharp(bytes).metadata());
  } catch {
    throw new Error(`${name} could not be read as an image.`);
  }
  if (format === "svg") { throw new Error(`${name} is an SVG image. Use a PNG, JPEG, GIF or WebP instead.`); }
  if (format === undefined || !READABLE.has(format)) { throw new Error(`${name} is not an image.`); }
  try {
    const { data, info } = await sharp(bytes, { autoOrient: true }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { data, w: info.width, h: info.height };
  } catch {
    throw new Error(`${name} could not be read as an image.`);
  }
}

function encode({ data, w, h }: Decoded, size: ReferenceSize, mediaType: ReferenceImage["mediaType"], quality?: number): Promise<Buffer> {
  const resized = sharp(data, { raw: { width: w, height: h, channels: 4 } })
    .resize(size.w, size.h, { fit: "fill", kernel: size.smooth ? "lanczos3" : "nearest" });
  // JPEG has no transparency: what was clear comes out white instead of black.
  return mediaType === "image/jpeg" ? resized.flatten({ background: "#ffffff" }).jpeg({ quality }).toBuffer() : resized.png().toBuffer();
}

/** `bytes` as Claude is shown it: sized for reading, and small enough to send. As prepareReference in reference.ts. */
export async function prepareReferenceBytes(bytes: Uint8Array, source: string): Promise<ReferenceImage> {
  const name = source.slice(0, MAX_REFERENCE_SOURCE) || "image";
  const image = await decode(bytes, name);
  const tries: Array<{ size: ReferenceSize; mediaType: ReferenceImage["mediaType"]; quality?: number }> = [
    { size: referenceSize(image.w, image.h), mediaType: "image/png" },
    ...JPEG_TRIES.map(([edge, quality]) => ({ size: referenceSize(image.w, image.h, edge), mediaType: "image/jpeg" as const, quality })),
  ];
  for (const { size, mediaType, quality } of tries) {
    const encoded = await encode(image, size, mediaType, quality);
    if (encoded.length <= MAX_REFERENCE_BYTES) {
      return { source: name, w: image.w, h: image.h, scale: size.scale, mediaType, data: base64(encoded) };
    }
  }
  throw new Error(`${name} has too much detail to send, even shrunk to ${JPEG_TRIES.at(-1)?.[0]} pixels.`);
}

/** The image at `url`, fetched from the web. Fails with a sentence Claude can act on. */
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

/** The pixels of a reference image as Claude was shown it. */
async function referencePixels(image: ReferenceImage): Promise<Pixels> {
  const { data, info } = await sharp(fromBase64(image.data)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { w: info.width, h: info.height, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) };
}

/** How a run the server holds gets images. */
export const serverImages: ImageAccess = { fetch: fetchReference, pixels: referencePixels };
