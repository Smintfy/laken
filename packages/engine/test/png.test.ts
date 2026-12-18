import { test } from "node:test";
import assert from "node:assert/strict";
import { crc32, inflateSync } from "node:zlib";
import { pack } from "../src/core/color.ts";
import { Img } from "../src/core/image.ts";
import { encodePng } from "./support/node.ts";
import { decodePng } from "./support/digest.ts";

function chunks(buf: Buffer): Array<{ type: string; data: Buffer; crcOk: boolean }> {
  const out = [];
  let o = 8;
  while (o < buf.length) {
    const len = buf.readUInt32BE(o), type = buf.toString("ascii", o + 4, o + 8);
    const data = buf.subarray(o + 8, o + 8 + len);
    out.push({ type, data, crcOk: (crc32(buf.subarray(o + 4, o + 8 + len)) >>> 0) === buf.readUInt32BE(o + 8 + len) });
    o += 12 + len;
  }
  return out;
}

test("png: indexed with transparency, valid CRCs, pixels survive inflate", () => {
  const img = new Img(2, 2);
  img.set(0, 0, pack(255, 0, 0));
  img.set(1, 1, pack(0, 0, 255, 128));
  const c = chunks(encodePng(img));
  assert.deepEqual(c.map((x) => x.type), ["IHDR", "PLTE", "tRNS", "IDAT", "IEND"]);
  assert.deepEqual(c.map((x) => x.crcOk), [true, true, true, true, true]);
  assert.deepEqual([...inflateSync(c[3].data)], [0, 0, 1, 0, 1, 2]);
  assert.deepEqual([...c[1].data], [255, 0, 0, 0, 0, 0, 0, 0, 255]);
  assert.deepEqual([...c[2].data], [255, 0, 128]);
});

test("png: RGBA when more than 256 colors", () => {
  const img = new Img(20, 20);
  for (let i = 0; i < 400; i++) { img.data[i] = pack(i % 256, Math.floor(i / 256), 7); }
  const c = chunks(encodePng(img));
  assert.equal(c[0].data[9], 6);
  const raw = inflateSync(c.find((x) => x.type === "IDAT")!.data);
  assert.equal(raw.length, 20 * (20 * 4 + 1));
  assert.deepEqual([...raw.subarray(0, 9)], [0, 0, 0, 7, 255, 1, 0, 7, 255]);
});

test("png: repeated scanlines and the 256th and 257th colors round-trip exactly", () => {
  for (const w of [256, 257]) {
    const img = new Img(w, 4);
    for (let i = 0; i < w; i++) { img.data[i] = pack(i >> 8, i & 255, 45, 128); }
    img.data.copyWithin(w, 0, w);
    img.data.copyWithin(2 * w, 0, w);
    img.data.fill(img.data[0], 3 * w);
    const png = encodePng(img);
    assert.equal(png[25], w === 256 ? 3 : 6);
    assert.ok(chunks(png).every((c) => c.crcOk));
    assert.deepEqual(decodePng(png).data, img.data);
  }
});
