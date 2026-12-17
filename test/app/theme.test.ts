import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { STAGE_INK } from "../../src/components/studio/draw-stage.ts";

const CSS = readFileSync(new URL("../../src/app/globals.css", import.meta.url), "utf8");

function tokens(selector: ":root" | ".dark"): Map<string, string> {
  const start = CSS.indexOf(`\n${selector} {`);
  assert.notEqual(start, -1, `globals.css has a ${selector} block`);
  const body = CSS.slice(start, CSS.indexOf("\n}", start));
  return new Map([...body.matchAll(/^\s*(--[\w-]+):\s*(.+);$/gm)].map(([, name, value]) => [name, value]));
}

const THEMES = { light: tokens(":root"), dark: tokens(".dark") };

test("the dark theme sets every token the light one does, so nothing in dark falls back to a light colour and nothing in light is left unset", () => {
  const light = [...THEMES.light.keys()].filter((name) => name !== "--radius").toSorted();
  assert.deepEqual([...THEMES.dark.keys()].toSorted(), light);
  assert.ok(light.includes("--port-art") && light.includes("--island-shadow"));
});

test("the open node's stage paints in its theme's tokens", () => {
  for (const theme of ["light", "dark"] as const) {
    const { checkerA, checkerB, ink, hardShadow } = STAGE_INK[theme];
    const t = THEMES[theme];
    assert.deepEqual(
      { checkerA, checkerB, ink, hardShadow },
      { checkerA: t.get("--checker-a"), checkerB: t.get("--checker-b"), ink: t.get("--ink"), hardShadow: t.get("--hard-shadow") },
      theme,
    );
  }
});
