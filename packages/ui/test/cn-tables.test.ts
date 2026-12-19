import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { build } from "cn/build";
import { cn } from "../src/lib/utils.ts";

test("cn merges the control sizes as heights and keeps one frame", () => {
  assert.equal(cn("h-8 h-control-lg"), "h-control-lg");
  assert.equal(cn("size-control size-[16px]"), "size-[16px]");
  assert.equal(cn("bevel p-2", "well"), "p-2 well");
});

test("the compiled tables are what `pnpm --filter @laken/ui cn-tables` writes from cn.config.ts", async () => {
  const folder = mkdtempSync(join(tmpdir(), "cn-tables-"));
  try {
    const { source } = await build({ cwd: fileURLToPath(new URL("../", import.meta.url)), full: true, css: false, config: "cn.config.ts", out: join(folder, "cn-tables.ts") });
    assert.equal(readFileSync(new URL("../src/lib/cn-tables.ts", import.meta.url), "utf8"), source);
  } finally {
    rmSync(folder, { recursive: true });
  }
});
