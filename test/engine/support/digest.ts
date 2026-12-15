// Everything an art source produces, reduced to short hashes: one per asset and per kind of
// output, so a changed pixel names the asset and the output it changed in.
import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";
import assert from "node:assert/strict";
import { unzipSync } from "fflate";
import { messageOf } from "../../../src/lib/engine/core/errors.ts";
import type { Img } from "../../../src/lib/engine/core/image.ts";
import { loadSource } from "../../../src/lib/engine/runtime/load.ts";
import type { EngineBuild } from "../../../src/lib/engine/runtime/protocol.ts";
import { Session } from "../../../src/lib/engine/runtime/session.ts";

type Part = string | ArrayBufferView | undefined;

export function sha(...parts: Array<Part>): string {
  const h = createHash("sha1");
  for (const p of parts) {
    if (p === undefined) { h.update("\0-"); }
    else if (typeof p === "string") { h.update("\0s" + p); }
    else { h.update("\0b").update(new Uint8Array(p.buffer, p.byteOffset, p.byteLength)); }
  }
  return h.digest("hex").slice(0, 12);
}

/** PNG -> packed 0xRRGGBBAA pixels. Reads what a viewer reads, so the encoder is free to change. */
export function decodePng(png: Uint8Array): { w: number; h: number; data: Uint32Array } {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let w = 0, h = 0, type = 0, plte: Uint8Array | undefined, trns: Uint8Array | undefined;
  const idat: Array<Uint8Array> = [];
  for (let o = 8; o < png.length; ) {
    const len = view.getUint32(o), name = String.fromCharCode(...png.subarray(o + 4, o + 8)), body = png.subarray(o + 8, o + 8 + len);
    if (name === "IHDR") {
      w = view.getUint32(o + 8);
      h = view.getUint32(o + 12);
      type = body[9];
      if (body[8] !== 8 || (type !== 3 && type !== 6) || body[12] !== 0) { throw new Error(`unsupported PNG: depth ${body[8]}, type ${type}, interlace ${body[12]}`); }
    } else if (name === "PLTE") { plte = body; }
    else if (name === "tRNS") { trns = body; }
    else if (name === "IDAT") { idat.push(body); }
    o += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = type === 3 ? 1 : 4, stride = w * bpp;
  if (raw.length !== (stride + 1) * h) { throw new Error(`PNG data is ${raw.length} bytes, expected ${(stride + 1) * h}`); }
  const px = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (stride + 1)], row = y * stride, src = y * (stride + 1) + 1;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? px[row + i - bpp] : 0, b = y > 0 ? px[row - stride + i] : 0, c = i >= bpp && y > 0 ? px[row - stride + i - bpp] : 0;
      let pred = 0;
      if (filter === 1) { pred = a; }
      else if (filter === 2) { pred = b; }
      else if (filter === 3) { pred = (a + b) >> 1; }
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) { throw new Error(`bad PNG filter ${filter}`); }
      px[row + i] = (raw[src + i] + pred) & 255;
    }
  }
  if (type === 3 && !plte) { throw new Error("indexed PNG without a palette"); }
  const data = new Uint32Array(w * h);
  for (let i = 0; i < data.length; i++) {
    if (type === 6) { data[i] = ((px[i * 4] << 24) | (px[i * 4 + 1] << 16) | (px[i * 4 + 2] << 8) | px[i * 4 + 3]) >>> 0; }
    else if (plte) {
      const k = px[i];
      data[i] = ((plte[k * 3] << 24) | (plte[k * 3 + 1] << 16) | (plte[k * 3 + 2] << 8) | (trns && k < trns.length ? trns[k] : 255)) >>> 0;
    }
  }
  return { w, h, data };
}

const pngHash = (bytes: Uint8Array): string => {
  const { w, h, data } = decodePng(bytes);
  return `${w}x${h} ${sha(data)}`;
};
/** JSON writes NaN and the infinities as null, and -0 as 0; a lamp can hold any of them. */
const exact = (_: string, v: unknown) => (typeof v === "number" && (!Number.isFinite(v) || Object.is(v, -0)) ? `number ${Object.is(v, -0) ? "-0" : v}` : v);
const imgHash = (img: Img): string => sha(`${img.w}x${img.h}`, img.data, img.norm, JSON.stringify(img.lamps ?? null, exact));
const counted = (hashes: Array<string>): string => `${hashes.length}:${sha(...hashes)}`;
const attempt = (f: () => string): string => {
  try { return f(); } catch (error) { return `error: ${messageOf(error)}`; }
};
const withoutTime = (state: EngineBuild) => JSON.stringify({ ...state, ms: 0 });

export interface Digest {
  /** "loaded", or the load error. */
  status: string;
  logs: Array<string>;
  /** Groups and sheets as the build reports them. */
  listing: string;
  /** Per asset, one entry per kind of output. */
  assets: Record<string, Record<string, string>>;
  /** Per file of the export archive. */
  files: Record<string, string>;
  exportNotes: string;
  /** The state of building the same source again. */
  rebuild: string;
}

const silent = { log() {}, info() {}, warn() {}, error() {}, debug() {} };

export function digest(source: string): Digest {
  const session = new Session(source);
  const state = session.build;
  const out: Digest = { status: "loaded", logs: state.logs, listing: "", assets: {}, files: {}, exportNotes: "", rebuild: "" };
  if (state.status === "failed") {
    out.status = `failed at ${state.error.loc}: ${state.error.message}`;
    out.rebuild = sha(withoutTime(new Session(source).build));
    return out;
  }
  out.listing = JSON.stringify({ groups: state.groups, sheets: state.sheets });
  const project = loadSource(source, session.file, { trace: true, console: silent });

  for (const a of state.assets) {
    const d: Record<string, string> = (out.assets[a.name] = {});
    d.info = `${a.kind}${a.part ? " part" : ""} at ${a.loc}, print ${a.print}`;
    if (!a.result.ok) {
      d.error = `${a.result.error.loc}: ${a.result.error.message}`;
      continue;
    }
    const r = a.result;
    d.result = `${r.w}x${r.h} ${r.steps} steps, ${r.frames} frames, ${r.loopMs}ms, hash ${r.hash}`;

    const b = project.build(a.name);
    d.image = imgHash(b.img);
    if (b.layers.length) { d.layers = counted(b.layers.map((l) => sha(l.name, imgHash(l.img)))); }
    if (b.anim) {
      d.timeline = JSON.stringify(b.anim);
      const frames = project.frames(a.name);
      d.frames = counted(frames.map((f) => sha(String(f.ms), imgHash(f.img))));
      // The layers of every frame, at the time each frame starts.
      let t = 0;
      d.frameLayers = counted(frames.flatMap((f) => {
        const layers = project.build(a.name, 0, t).layers.map((l) => sha(l.name, imgHash(l.img)));
        t += f.ms;
        return layers;
      }));
    }

    const p = session.asset(a.name, true), thumb = session.asset(a.name, false);
    assert.ok(p && thumb, `no payload for ${a.name}`);
    d.payload = sha(JSON.stringify([p.name, p.kind, p.w, p.h, p.loc, p.palette, p.layers]), p.image, ...p.anim.flatMap((f) => [String(f.ms), f.image]));
    d.steps = counted(p.steps.map((s) => sha(s.label, s.loc, `${s.w}x${s.h}`, s.full, s.changes)));
    d.thumb = sha(thumb.image);
    d.ascii = attempt(() => sha(session.ascii(a.name)));
    d.preview = attempt(() => {
      const v = session.preview(a.name);
      return `${v.w}x${v.h} at ${v.scale}x, ${v.frames} of ${v.totalFrames}: ${pngHash(v.png)}`;
    });
    d.png = attempt(() => pngHash(session.exportAsset(a.name, "png", 2).bytes));
    if (r.frames) { d.gif = attempt(() => sha(session.exportAsset(a.name, "gif", 2).bytes)); }
  }

  const all = session.exportAll();
  const files = unzipSync(all.file.bytes);
  for (const path of Object.keys(files).sort()) { out.files[path] = path.endsWith(".png") ? pngHash(files[path]) : sha(files[path]); }
  out.exportNotes = sha(all.file.filename, JSON.stringify(all.lines), JSON.stringify(all.errors));
  out.rebuild = sha(withoutTime(new Session(source).build));
  return out;
}
