import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { prepareReferenceBytes, serverImages } from "../../src/lib/agent/server-images.ts";
import { fromBase64 } from "../../src/lib/agent/reference.ts";

/** A `w` x `h` PNG whose left half is opaque red and right half clear. */
function halves(w: number, h: number): Promise<Buffer> {
  const data = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w / 2; x++) { data.set([255, 0, 0, 255], (y * w + x) * 4); }
  }
  return sharp(data, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer();
}

/** A `w` x `h` PNG of noise, which no PNG of the reference budget holds. */
function noise(w: number, h: number): Promise<Buffer> {
  const data = Buffer.alloc(w * h * 3);
  let seed = 7;
  for (let i = 0; i < data.length; i++) { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; data[i] = seed >> 16; }
  return sharp(data, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
}

test("pixel art grows by a whole factor with hard edges, and its pixels read back exactly", async () => {
  const image = await prepareReferenceBytes(await halves(16, 8), "https://example.com/hero.png");
  assert.deepEqual({ ...image, data: image.data.length > 0 }, { source: "https://example.com/hero.png", w: 16, h: 8, scale: 48, mediaType: "image/png", data: true });
  const pixels = await serverImages.pixels(image);
  assert.deepEqual([pixels.w, pixels.h], [768, 384]);
  const at = (x: number, y: number) => [...pixels.data.subarray((y * pixels.w + x) * 4, (y * pixels.w + x) * 4 + 4)];
  assert.deepEqual([at(0, 0), at(383, 383), at(384, 0), at(767, 383)], [[255, 0, 0, 255], [255, 0, 0, 255], [0, 0, 0, 0], [0, 0, 0, 0]]);
});

test("an image too detailed for a PNG is sent as a JPEG, shrunk until it fits", async () => {
  const image = await prepareReferenceBytes(await noise(1200, 900), "photo");
  assert.equal(image.mediaType, "image/jpeg");
  assert.ok(fromBase64(image.data).length <= 150_000);
  const { width, height } = await sharp(fromBase64(image.data)).metadata();
  assert.equal(width !== undefined && height !== undefined && Math.max(width, height) < 1200, true);
});

test("an SVG and bytes that are no image are refused with a sentence that names them", async () => {
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>`);
  await assert.rejects(prepareReferenceBytes(svg, "logo.svg"), { message: "logo.svg is an SVG image. Use a PNG, JPEG, GIF or WebP instead." });
  await assert.rejects(prepareReferenceBytes(Buffer.from("hello"), "notes.txt"), { message: "notes.txt could not be read as an image." });
});

test("a fetch the server refuses fails with the fetcher's sentence", async () => {
  await assert.rejects(serverImages.fetch("http://169.254.169.254/latest/meta-data"), { message: "That address is on a private network. Ask the user to attach the image instead." });
});
