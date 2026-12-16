import { test } from "node:test";
import assert from "node:assert/strict";
import { createToolRunner, hostWhile } from "../../src/lib/agent/execute.ts";
import type { References } from "../../src/lib/agent/execute.ts";
import type { ReferenceImage } from "../../src/lib/agent/tools.ts";
import type { Pixels } from "../../src/lib/agent/trace.ts";
import { noReferences, testHost } from "./host.ts";

const SLIME = `use("pico8")\nsprite("slime", "8b\\nb8")`;

test("write_art replaces the file, reports the build, and attaches the previews asked for", async () => {
  const { host, state } = testHost();
  const out = await createToolRunner(host, noReferences)({ toolName: "write_art", input: { source: SLIME, view: ["slime"] } });
  assert.equal(state.source, SLIME);
  assert.deepEqual(state.seen, [SLIME]);
  assert.ok(out.ok && out.toolName === "write_art");
  assert.match(out.output.report, /^art\.js built in \d+ms: 1 assets, 0 errors\.\nchanged \(1\):\n {2}sprite slime 2x2$/);
  assert.deepEqual([out.output.assets, out.output.errors], [1, 0]);
  const [p] = out.output.previews;
  assert.deepEqual({ ...p, png: "" }, { name: "slime", w: 2, h: 2, scale: 16, frames: 1, totalFrames: 1, png: "" });
  assert.equal(Buffer.from(p.png, "base64").subarray(1, 4).toString(), "PNG");
});

test("write_art of a file that does not load reports the error and shows nothing", async () => {
  const { host } = testHost();
  const out = await createToolRunner(host, noReferences)({ toolName: "write_art", input: { source: `sprite("a", "8"`, view: ["a"] } });
  assert.ok(out.ok && out.toolName === "write_art");
  assert.equal(out.output.report, "art.js did not load, so nothing was built.\nerror: art.js:1:16: missing ) after argument list");
  assert.deepEqual([out.output.assets, out.output.errors, out.output.previews], [0, 1, []]);
});

test("edit_art needs old_string to match exactly once, and treats new_string literally", async () => {
  const { host, state } = testHost(SLIME);
  const run = createToolRunner(host, noReferences);
  const failure = async (input: { old_string: string; new_string: string }) => {
    const out = await run({ toolName: "edit_art", input });
    return out.ok ? "ok" : out.errorText;
  };
  assert.equal(await failure({ old_string: "nope", new_string: "x" }), "old_string was not found in art.js. Call read_art and copy the text exactly, including spaces and line breaks.");
  assert.equal(await failure({ old_string: "8", new_string: "9" }), "old_string occurs 3 times in art.js. Add surrounding text to make it unique, or set replace_all.");
  assert.equal(await failure({ old_string: "slime", new_string: "slime" }), "old_string and new_string are the same, so nothing would change.");
  assert.equal(state.source, SLIME);

  const out = await run({ toolName: "edit_art", input: { old_string: `"slime"`, new_string: `"$&_2"` } });
  assert.equal(out.ok, true);
  assert.equal(state.source, `use("pico8")\nsprite("$&_2", "8b\\nb8")`);

  await run({ toolName: "edit_art", input: { old_string: "b", new_string: "c", replace_all: true } });
  assert.equal(state.source, `use("pico8")\nsprite("$&_2", "8c\\nc8")`);
});

test("calls issued together run one after another, so no edit is lost", async () => {
  const { host, state } = testHost(SLIME);
  const run = createToolRunner(host, noReferences);
  const both = [
    run({ toolName: "edit_art", input: { old_string: `"slime"`, new_string: `"blob"` } }),
    run({ toolName: "edit_art", input: { old_string: `use("pico8")`, new_string: `use("sweetie16")` } }),
  ];
  assert.deepEqual((await Promise.all(both)).map((o) => o.ok), [true, true]);
  assert.equal(state.source, `use("sweetie16")\nsprite("blob", "8b\\nb8")`);
  assert.equal(state.builds, 2);
});

test("view_assets shows what it can and says why it could not show the rest", async () => {
  const { host } = testHost(SLIME);
  const out = await createToolRunner(host, noReferences)({ toolName: "view_assets", input: { names: ["slime", "slme"] } });
  assert.ok(out.ok && out.toolName === "view_assets");
  assert.deepEqual(out.output.previews.map((p) => p.name), ["slime"]);
  assert.deepEqual(out.output.notes, ["Could not show 'slme': unknown asset 'slme' (did you mean 'slime'?)"]);
});

test("ascii_asset and read_art return text; reading marks the file as seen", async () => {
  const { host, state } = testHost(SLIME);
  const run = createToolRunner(host, noReferences);
  assert.deepEqual(await run({ toolName: "ascii_asset", input: { name: "slime" } }), { ok: true, toolName: "ascii_asset", output: "    01\n  0 8b\n  1 b8" });
  assert.deepEqual(await run({ toolName: "ascii_asset", input: { name: "x" } }), { ok: false, toolName: "ascii_asset", errorText: "unknown asset 'x'" });
  assert.deepEqual(state.seen, []);
  assert.deepEqual(await run({ toolName: "read_art", input: {} }), { ok: true, toolName: "read_art", output: `   1\tuse("pico8")\n   2\tsprite("slime", "8b\\nb8")` });
  assert.deepEqual(state.seen, [SLIME]);
  assert.deepEqual(await createToolRunner(testHost().host, noReferences)({ toolName: "read_art", input: {} }), { ok: true, toolName: "read_art", output: "(art.js is empty)" });
});

test("what Claude is marked as having seen is the text it wrote, not what the user typed meanwhile", async () => {
  const { host, state } = testHost();
  const apply = host.applySource;
  host.applySource = async (source) => {
    const built = await apply(source);
    state.source = source + "\n// typed by the user during the build";
    return built;
  };
  await createToolRunner(host, noReferences)({ toolName: "write_art", input: { source: SLIME } });
  assert.deepEqual(state.seen, [SLIME]);
  assert.notEqual(state.source, SLIME);
});

test("ascii_asset prints one frame or a region, and refuses a dump too large to read", async () => {
  const big = `use("pico8")\nanim("wide", { w: 200, h: 100, frames: 4 }, (c) => c.px(c.frame, 0, "8"))\nsprite("slime", "8b\\nb8")`;
  const { host } = testHost(big);
  const run = createToolRunner(host, noReferences);
  const text = async (input: { name: string; frame?: number; region?: [number, number, number, number] }) => {
    const out = await run({ toolName: "ascii_asset", input });
    return out.ok ? (out.toolName === "ascii_asset" ? out.output : `wrong tool ${out.toolName}`) : `ERROR ${out.errorText}`;
  };
  assert.equal(await text({ name: "wide" }), "ERROR 'wide' prints as 83706 characters, too much to read at once (the limit is 30000). Pass region [x, y, w, h] to print the part you need, and frame to print one frame of an anim.");
  assert.equal(await text({ name: "wide", frame: 2, region: [0, 0, 4, 2] }), "frame 2 (125ms)\nregion x 0..3, y 0..1\n    0   \n    0123\n  0 ..8.\n  1 ....");
  assert.equal(await text({ name: "wide", frame: 9 }), "ERROR 'wide' has frames 0 to 3, not 9");
  assert.equal(await text({ name: "slime", region: [1, 0, 5, 5] }), "region x 1..1, y 0..1\n    1\n  0 b\n  1 8");
  assert.equal(await text({ name: "slime", region: [9, 9, 1, 1] }), "ERROR region [9, 9, 1, 1] is outside the 2x2 image");
  assert.equal(await text({ name: "slime", frame: 1 }), "ERROR 'slime' is not animated, so it has no frame 1");
});

test("a tool call left over from a closed conversation cannot write the file or mark it seen", async () => {
  const { host, state } = testHost(SLIME);
  let live = true;
  const run = createToolRunner(hostWhile(host, () => live), noReferences);
  assert.equal((await run({ toolName: "edit_art", input: { old_string: `"slime"`, new_string: `"blob"` } })).ok, true);
  assert.equal(state.seen.length, 1);

  live = false;
  const late = await run({ toolName: "write_art", input: { source: `sprite("late", "8")` } });
  assert.deepEqual(late, { ok: false, toolName: "write_art", errorText: "This conversation was closed before the change was made." });
  await run({ toolName: "read_art", input: {} });
  assert.equal(state.source, `use("pico8")\nsprite("blob", "8b\\nb8")`);
  assert.equal(state.seen.length, 1);
});

test("fetch_image gets the image through the fetcher it is given, waits its turn, and reports a failure as its sentence", async () => {
  const { host, state } = testHost(SLIME);
  const cat: ReferenceImage = { source: "https://example.com/cat.png", w: 32, h: 32, scale: 24, mediaType: "image/png", data: "iVBORw0KGgo=" };
  const asked: Array<string> = [];
  const fetch = async (url: string) => {
    asked.push(`${url} after ${state.builds} builds`);
    if (url.includes("private")) { throw new Error("That address is on a private network. Ask the user to attach the image instead."); }
    return cat;
  };
  const run = createToolRunner(host, { ...noReferences, fetch });
  const [, fetched, refused] = await Promise.all([
    run({ toolName: "write_art", input: { source: SLIME } }),
    run({ toolName: "fetch_image", input: { url: "https://example.com/cat" } }),
    run({ toolName: "fetch_image", input: { url: "http://private.example/" } }),
  ]);
  assert.deepEqual(fetched, { ok: true, toolName: "fetch_image", output: cat });
  assert.deepEqual(refused, { ok: false, toolName: "fetch_image", errorText: "That address is on a private network. Ask the user to attach the image instead." });
  assert.deepEqual(asked, ["https://example.com/cat after 1 builds", "http://private.example/ after 1 builds"]);
  assert.deepEqual([state.source, state.seen], [SLIME, [SLIME]]);
});

/** A picture of `rows`: each character a square of `scale` pixels in its color. */
function picture(rows: Array<string>, colors: Record<string, [number, number, number]>, scale: number): Pixels {
  const w = rows[0].length * scale, h = rows.length * scale, data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { data.set([...colors[rows[Math.floor(i / w / scale)][Math.floor((i % w) / scale)]], 255], i * 4); }
  return { w, h, data };
}

const shot = (data: string): ReferenceImage => ({ source: "shot.png", w: 32, h: 32, scale: 1, mediaType: "image/png", data });
const TILE = picture(["....", ".rw.", ".wr.", "...."], { ".": [100, 100, 100], r: [226, 88, 94], w: [255, 246, 224] }, 8);

test("trace_reference adds the art in the newest image of that source as a sprite, and leaves the file above it alone", async () => {
  const { host, state } = testHost(SLIME);
  const read: Array<string> = [];
  const references: References = { ...noReferences, shown: () => [shot("b2xk"), { ...shot("Y2F0"), source: "cat.png" }, shot("bmV3")], pixels: async (image) => { read.push(image.data); return TILE; } };
  const out = await createToolRunner(host, references)({ toolName: "trace_reference", input: { image: "shot.png", name: "tile" } });
  assert.deepEqual(read, ["bmV3"]);
  const code = `// Traced from shot.png.\npal({ a: "#e2585e", b: "#fff6e0" })\nsprite("tile", \`\n  ab\n  ba\n\`)\n`;
  assert.equal(state.source, `${SLIME}\n\n${code}`);
  assert.deepEqual(state.seen, [state.source]);
  assert.ok(out.ok && out.toolName === "trace_reference");
  assert.equal(out.output.report.replace(/\d+ms/, "0ms"), [
    "Traced shot.png into sprite 'tile': 2x2 art pixels in 2 colors, read from pixel art enlarged 8x.",
    "The flat #646464 around the art was made transparent and cropped away.",
    `It was added at the end of the file as pal({ a: "#e2585e", b: "#fff6e0" }) and one grid of those keys.`,
    "art.js built in 0ms: 2 assets, 0 errors.",
    "changed (1):",
    "  sprite tile 2x2",
    "1 other assets are unchanged.",
  ].join("\n"));
  assert.deepEqual(out.output.previews.map((p) => [p.name, p.w, p.h]), [["tile", 2, 2]]);
  assert.equal(await host.engine.ascii("tile"), await testHost(`pal({ a: "#e2585e", b: "#fff6e0" })\nsprite("tile", "ab\\nba")`).host.engine.ascii("tile"));
});

test("trace_reference of an empty file writes only the trace; a missing image or one that is not pixel art fails with the reason and writes nothing", async () => {
  const { host, state } = testHost();
  const photo: Pixels = { w: 64, h: 64, data: Uint8ClampedArray.from({ length: 64 * 64 * 4 }, (_, i) => (i % 4 === 3 ? 255 : ((i >> 2) * [37, 91, 53][i % 4]) % 256)) };
  const references: References = { ...noReferences, shown: () => [shot("YQ=="), { ...shot("Yg=="), source: "photo.jpg" }], pixels: async (image) => (image.source === "photo.jpg" ? photo : TILE) };
  const run = createToolRunner(host, references);
  assert.deepEqual(await run({ toolName: "trace_reference", input: { image: "tile.png", name: "tile" } }), { ok: false, toolName: "trace_reference", errorText: "No reference image has the source 'tile.png'. This conversation has: shot.png, photo.jpg." });
  assert.deepEqual(await createToolRunner(host, noReferences)({ toolName: "trace_reference", input: { image: "shot.png", name: "tile" } }), { ok: false, toolName: "trace_reference", errorText: "This conversation has no reference image to trace." });
  assert.deepEqual(await run({ toolName: "trace_reference", input: { image: "photo.jpg", name: "photo" } }), {
    ok: false, toolName: "trace_reference",
    errorText: "The image has more than 62 colors (it shows no pixel grid, so each of its pixels was read as one art pixel), so it is not pixel art that can be traced. Draw from it by eye instead.",
  });
  assert.deepEqual([state.source, state.builds], ["", 0]);

  const kept = await run({ toolName: "trace_reference", input: { image: "shot.png", name: "tile", keep_backdrop: true } });
  assert.equal(state.source, `// Traced from shot.png.\npal({ a: "#646464", b: "#e2585e", c: "#fff6e0" })\nsprite("tile", \`\n  aaaa\n  abca\n  acba\n  aaaa\n\`)\n`);
  assert.ok(kept.ok && kept.toolName === "trace_reference" && kept.output.report.startsWith("Traced shot.png into sprite 'tile': 4x4 art pixels in 3 colors, read from pixel art enlarged 8x.\nIt was added"));
});

test("a trace of a reference the studio keeps as a JPEG says its colors are near, not exact", async () => {
  const references: References = { ...noReferences, shown: () => [{ ...shot("YQ=="), mediaType: "image/jpeg" }], pixels: async () => TILE };
  const out = await createToolRunner(testHost().host, references)({ toolName: "trace_reference", input: { image: "shot.png", name: "tile" } });
  assert.ok(out.ok && out.toolName === "trace_reference");
  assert.deepEqual(out.output.report.split("\n").slice(2, 4), [
    `It was added at the end of the file as pal({ a: "#e2585e", b: "#fff6e0" }) and one grid of those keys.`,
    "The studio keeps this reference as a JPEG, which moves colors a step or two: the shapes are the art's own, the colors very near it.",
  ]);
});
