import { test } from "node:test";
import assert from "node:assert/strict";
import { offScale } from "@laken/ui/guards/size-scale";

test("controls are 24, 32 or 40px tall, and padding, margin and gaps sit on the 4px grid", () => {
  assert.deepEqual(offScale(new URL("../../", import.meta.url), ["src/components", "src/app"]), []);
});
