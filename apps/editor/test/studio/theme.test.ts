import { test } from "node:test";
import assert from "node:assert/strict";
import { themeTokens } from "@laken/ui/guards/tokens";
import { STAGE_INK } from "../../src/components/studio/draw-stage.ts";

test("the open node's stage paints in its theme's tokens", () => {
  const themes = themeTokens();
  for (const theme of ["light", "dark"] as const) {
    const { checkerA, checkerB, ink, hardShadow } = STAGE_INK[theme];
    const t = themes[theme];
    assert.deepEqual(
      { checkerA, checkerB, ink, hardShadow },
      { checkerA: t.get("--checker-a"), checkerB: t.get("--checker-b"), ink: t.get("--ink"), hardShadow: t.get("--hard-shadow") },
      theme,
    );
  }
});
