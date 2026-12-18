import { test } from "node:test";
import assert from "node:assert/strict";
import { Engine } from "../src/runtime/engine.ts";

const engine = new Engine();
const glow = (options: string) => `use("pico8"); pal({ k: 0, d: 5, m: 6, w: 7, y: 10 }); ramps("kdmw"); scene("s", { w: 9, h: 1, bg: "k" }, px(4, 0, "y"), glow("y", ${options}))`;
const hex = (i: number) => `#${i.toString(16).padStart(6, "0")}`;

test("colors lists what the file's palette keys draw, most used first, and leaves out a key it never draws and a part's colors", () => {
  const source = `use(["#102030", "#405060", "#708090", "#a0b0c0"]); sprite("a", "001"); sprite("_p", "3")`;
  assert.deepEqual(engine.colors(source), {
    status: "read",
    written: [{ color: "#102030", count: 2 }, { color: "#405060", count: 1 }],
    more: 0,
    made: 0,
  });
});

test("colors lists a color the file writes as a #hex literal, in any case and in short form", () => {
  const source = `use([]); sprite("a", { w: 3, h: 1 }, px(0, 0, "#abcdef"), px(1, 0, "#ABCDEF"), px(2, 0, "#f00"))`;
  assert.deepEqual(engine.colors(source), { status: "read", written: [{ color: "#abcdef", count: 2 }, { color: "#ff0000", count: 1 }], more: 0, made: 0 });
});

test("colors counts as made, never lists, a partly transparent pixel", () => {
  const source = `use(["#000000"]); sprite("a", { w: 2, h: 1 }, px(0, 0, "#ff000080"), px(1, 0, "0"))`;
  assert.deepEqual(engine.colors(source), { status: "read", written: [{ color: "#000000", count: 1 }], more: 0, made: 1 });
});

test("colors counts as made the colors lighting computes", () => {
  const source = `use(["#ffffff"]); scene("s", { w: 8, h: 1, bg: "0" }, lamp(0, 0, { r: 6 }), lighting({ cell: 1 }))`;
  assert.deepEqual(engine.colors(source), { status: "read", written: [{ color: "#ffffff", count: 1 }], more: 0, made: 6 });
});

test("colors counts a glow's halo as made, and a glow along a ramp as palette colors", () => {
  assert.deepEqual(engine.colors(glow("{ r: 3 }")), { status: "read", written: [{ color: "#000000", count: 2 }, { color: "#ffec27", count: 1 }], more: 0, made: 3 });
  assert.deepEqual(engine.colors(glow("{ r: 3, ramp: 3 }")), {
    status: "read",
    written: [{ color: "#000000", count: 4 }, { color: "#5f574f", count: 2 }, { color: "#c2c3c7", count: 2 }, { color: "#ffec27", count: 1 }],
    more: 0,
    made: 0,
  });
});

test("colors answers a file that does not load as its build does", () => {
  const source = `use("nope")`;
  const error = { message: "art.js:1:1: unknown palette 'nope' (have: pico8, sweetie16, db16, endesga32, gray8)", loc: "art.js:1:1" };
  const build = engine.build(source);
  assert.deepEqual([engine.colors(source), build.status === "failed" ? build.error : null], [{ status: "failed", error }, error]);
});

test("colors lists 256 written colors and counts the rest", () => {
  const dots = Array.from({ length: 300 }, (_, i) => `px(${i}, 0, "${hex(i + 1)}")`);
  const source = `use([]); sprite("many", { w: 301, h: 2 }, ${dots.join(", ")}, px(0, 1, "${hex(300)}"))`;
  const colors = engine.colors(source);
  assert.ok(colors.status === "read");
  assert.equal(colors.written.length, 256);
  assert.deepEqual(colors.written.slice(0, 3), [{ color: "#00012c", count: 2 }, { color: "#000001", count: 1 }, { color: "#000002", count: 1 }]);
  assert.deepEqual(colors.written.at(-1), { color: "#0000ff", count: 1 });
  assert.deepEqual([colors.more, colors.made], [44, 0]);
});
