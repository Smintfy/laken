import { test } from "node:test";
import assert from "node:assert/strict";
import { createToolRunner, hostWhile } from "../../src/lib/agent/execute.ts";
import type { FetchImage } from "../../src/lib/agent/execute.ts";
import type { ReferenceImage } from "../../src/lib/agent/tools.ts";
import { noFetch, testHost } from "./host.ts";

const SLIME = `use("pico8")\nsprite("slime", "8b\\nb8")`;

test("write_art replaces the file, reports the build, and attaches the previews asked for", async () => {
  const { host, state } = testHost();
  const out = await createToolRunner(host, noFetch)({ toolName: "write_art", input: { source: SLIME, view: ["slime"] } });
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
  const out = await createToolRunner(host, noFetch)({ toolName: "write_art", input: { source: `sprite("a", "8"`, view: ["a"] } });
  assert.ok(out.ok && out.toolName === "write_art");
  assert.equal(out.output.report, "art.js did not load, so nothing was built.\nerror: art.js:1:16: missing ) after argument list");
  assert.deepEqual([out.output.assets, out.output.errors, out.output.previews], [0, 1, []]);
});

test("edit_art needs old_string to match exactly once, and treats new_string literally", async () => {
  const { host, state } = testHost(SLIME);
  const run = createToolRunner(host, noFetch);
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
  const run = createToolRunner(host, noFetch);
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
  const out = await createToolRunner(host, noFetch)({ toolName: "view_assets", input: { names: ["slime", "slme"] } });
  assert.ok(out.ok && out.toolName === "view_assets");
  assert.deepEqual(out.output.previews.map((p) => p.name), ["slime"]);
  assert.deepEqual(out.output.notes, ["Could not show 'slme': unknown asset 'slme' (did you mean 'slime'?)"]);
});

test("ascii_asset and read_art return text; reading marks the file as seen", async () => {
  const { host, state } = testHost(SLIME);
  const run = createToolRunner(host, noFetch);
  assert.deepEqual(await run({ toolName: "ascii_asset", input: { name: "slime" } }), { ok: true, toolName: "ascii_asset", output: "    01\n  0 8b\n  1 b8" });
  assert.deepEqual(await run({ toolName: "ascii_asset", input: { name: "x" } }), { ok: false, toolName: "ascii_asset", errorText: "unknown asset 'x'" });
  assert.deepEqual(state.seen, []);
  assert.deepEqual(await run({ toolName: "read_art", input: {} }), { ok: true, toolName: "read_art", output: `   1\tuse("pico8")\n   2\tsprite("slime", "8b\\nb8")` });
  assert.deepEqual(state.seen, [SLIME]);
  assert.deepEqual(await createToolRunner(testHost().host, noFetch)({ toolName: "read_art", input: {} }), { ok: true, toolName: "read_art", output: "(art.js is empty)" });
});

test("what Claude is marked as having seen is the text it wrote, not what the user typed meanwhile", async () => {
  const { host, state } = testHost();
  const apply = host.applySource;
  host.applySource = async (source) => {
    const built = await apply(source);
    state.source = source + "\n// typed by the user during the build";
    return built;
  };
  await createToolRunner(host, noFetch)({ toolName: "write_art", input: { source: SLIME } });
  assert.deepEqual(state.seen, [SLIME]);
  assert.notEqual(state.source, SLIME);
});

test("ascii_asset prints one frame or a region, and refuses a dump too large to read", async () => {
  const big = `use("pico8")\nanim("wide", { w: 200, h: 100, frames: 4 }, (c) => c.px(c.frame, 0, "8"))\nsprite("slime", "8b\\nb8")`;
  const { host } = testHost(big);
  const run = createToolRunner(host, noFetch);
  const text = async (input: { name: string; frame?: number; region?: [number, number, number, number] }) => {
    const out = await run({ toolName: "ascii_asset", input });
    return out.ok ? (out.toolName === "ascii_asset" ? out.output : `wrong tool ${out.toolName}`) : `ERROR ${out.errorText}`;
  };
  assert.equal(await text({ name: "wide" }), "ERROR 'wide' prints as 83706 characters, too much to read at once (the limit is 30000). Pass region [x, y, w, h] to print the part you need, and frame to print one frame of an anim.");
  assert.equal(await text({ name: "wide", frame: 2, region: [0, 0, 4, 2] }), "frame 2 (125ms)\nregion x 0..3, y 0..1\n    0   \n    0123\n  0 ..8.\n  1 ....");
  assert.equal(await text({ name: "wide", frame: 9 }), "ERROR 'wide' has frames 0 to 3, not 9");
  assert.equal(await text({ name: "slime", region: [1, 0, 5, 5] }), "region x 1..1, y 0..1\n    1\n  0 b\n  1 8");
  assert.equal(await text({ name: "slime", region: [9, 9, 1, 1] }), "ERROR region [9, 9, 1, 1] is outside the 2x2 image");
  assert.equal(await text({ name: "slime", frame: 1 }), "ERROR 'slime' is not an anim, so it has no frame 1");
});

test("a tool call left over from a closed conversation cannot write the file or mark it seen", async () => {
  const { host, state } = testHost(SLIME);
  let live = true;
  const run = createToolRunner(hostWhile(host, () => live), noFetch);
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
  const fetchImage: FetchImage = async (url) => {
    asked.push(`${url} after ${state.builds} builds`);
    if (url.includes("private")) { throw new Error("That address is on a private network. Ask the user to attach the image instead."); }
    return cat;
  };
  const run = createToolRunner(host, fetchImage);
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
