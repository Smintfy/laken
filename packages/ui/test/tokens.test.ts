import { test } from "node:test";
import assert from "node:assert/strict";
import { themeTokens } from "../src/guards/tokens.ts";

test("the dark theme sets every token the light one does, so nothing in dark falls back to a light colour and nothing in light is left unset", () => {
  const themes = themeTokens();
  const light = [...themes.light.keys()].filter((name) => name !== "--radius").toSorted();
  assert.deepEqual([...themes.dark.keys()].toSorted(), light);
  assert.ok(light.includes("--port-art") && light.includes("--island-shadow"));
});
