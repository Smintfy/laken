// Renders every claude-pxl example twice, once with upstream's Node loader and once with the
// port in src/lib/pxl/runtime, and fails on any difference in pixels, animation frames,
// painting-step labels and source locations, GIF bytes or output files.
//
//   node scripts/pxl-parity.ts [path to claude-pxl]
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { wrap } from "../src/lib/pxl/core/errors.ts";
import type { Project } from "../src/lib/pxl/core/project.ts";
import { encodeGif } from "../src/lib/pxl/runtime/gif.ts";
import { loadSource } from "../src/lib/pxl/runtime/load.ts";
import { buildOutputs } from "../src/lib/pxl/runtime/outputs.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const upstream = resolve(process.argv[2] ?? process.env.PXL_UPSTREAM ?? join(root, "..", "games", "claude-pxl"));
const up = {
  load: (await import(join(upstream, "src/node/load.ts"))).loadProject as (file: string, opts: { trace: boolean }) => Project,
  gif: (await import(join(upstream, "src/node/gif.ts"))).encodeGif as typeof encodeGif,
  write: (await import(join(upstream, "src/node/output.ts"))).writeOutputs as (p: Project, out: string) => { lines: string[]; errors: Error[] },
};

/** Everything observable about one asset, as comparable text. */
function describe(p: Project, name: string, gif: typeof encodeGif): Record<string, string> {
  try {
    const b = p.build(name);
    const frames = p.frames(name);
    return {
      image: `${b.img.w}x${b.img.h} ${b.img.hash()}`,
      frames: frames.map((f) => `${f.ms}:${f.img.hash()}`).join(" "),
      steps: (b.trace?.frames ?? []).map((f) => `${f.label} @ ${f.loc}`).join("\n"),
      gif: frames.length ? Buffer.from(gif(frames)).toString("base64") : "",
    };
  } catch (e) {
    return { error: wrap(e).message };
  }
}

/** PNG as chunk type + content, with pixel data inflated (the two encoders compress differently). */
function pngChunks(buf: Buffer): string {
  const out: string[] = [];
  for (let o = 8; o < buf.length; ) {
    const len = buf.readUInt32BE(o), type = buf.toString("ascii", o + 4, o + 8);
    const data = buf.subarray(o + 8, o + 8 + len);
    out.push(`${type}:${(type === "IDAT" ? inflateSync(data) : data).toString("base64")}`);
    o += 12 + len;
  }
  return out.join("|");
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
}

const comparable = (path: string, bytes: Buffer) => (path.endsWith(".png") ? pngChunks(bytes) : bytes.toString("base64"));

let failures = 0;
const fail = (what: string, a: string, b: string) => {
  failures++;
  console.error(`MISMATCH ${what}\n  upstream: ${a.slice(0, 300)}\n  port:     ${b.slice(0, 300)}`);
};

for (const file of readdirSync(join(upstream, "examples")).filter((n) => n.endsWith(".px.js")).sort()) {
  const path = join(upstream, "examples", file);
  const a = up.load(path, { trace: true });
  const b = loadSource(readFileSync(path, "utf8"), basename(path), { trace: true });
  if (a.order.join() !== b.order.join()) fail(`${file} asset order`, a.order.join(), b.order.join());

  let steps = 0, gifs = 0;
  for (const name of a.order) {
    const da = describe(a, name, up.gif), db = describe(b, name, encodeGif);
    for (const key of new Set([...Object.keys(da), ...Object.keys(db)]))
      if (da[key] !== db[key]) fail(`${file} ${name} ${key}`, String(da[key]), String(db[key]));
    steps += da.steps ? da.steps.split("\n").length : 0;
    gifs += da.gif ? 1 : 0;
  }

  const dir = mkdtempSync(join(tmpdir(), "pxl-parity-"));
  try {
    const ra = up.write(a, dir), rb = buildOutputs(b);
    const written = new Map(walk(dir).map((f) => [relative(dir, f), comparable(f, readFileSync(f))]));
    const built = new Map(rb.files.map((f) => [f.path, comparable(f.path, Buffer.from(f.bytes))]));
    if ([...written.keys()].sort().join() !== [...built.keys()].sort().join())
      fail(`${file} output paths`, [...written.keys()].sort().join(), [...built.keys()].sort().join());
    for (const [p, body] of written) if (built.has(p) && built.get(p) !== body) fail(`${file} output ${p}`, body, built.get(p)!);
    if (ra.lines.join("\n") !== rb.lines.join("\n")) fail(`${file} build lines`, ra.lines.join("\n"), rb.lines.join("\n"));
    if (ra.errors.map((e) => e.message).join("\n") !== rb.errors.map((e) => e.message).join("\n"))
      fail(`${file} build errors`, ra.errors.map((e) => e.message).join("\n"), rb.errors.map((e) => e.message).join("\n"));
    console.log(`${file.padEnd(26)} ${String(a.order.length).padStart(3)} assets ${String(steps).padStart(5)} steps ${String(gifs).padStart(3)} gifs ${String(written.size).padStart(4)} files`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(failures ? `pxl-parity: ${failures} mismatch(es)` : "pxl-parity: port matches upstream");
process.exit(failures ? 1 : 0);
