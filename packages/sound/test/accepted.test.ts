import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import { soundDefinitionSchema } from "../src/core/schema.ts";

const accepted: Array<{ from: string; definition: unknown }> = JSON.parse(await readFile(new URL("accepted.json", import.meta.url), "utf8"));

const WHY =
  "accepted.json holds definitions Laken has accepted and users may have stored. A project drops a sound whose stored " +
  "definition no longer parses when it loads, so a schema that refuses one of these loses users' sounds without a word. " +
  "Loosen the schema back, or migrate stored definitions as they load. Never take a definition out of accepted.json: it only grows.";

test("every definition Laken has accepted still parses as stored", () => {
  assert.ok(accepted.length >= 25, `accepted.json shrank to ${accepted.length} definitions. ${WHY}`);
  for (const { from, definition } of accepted) {
    const parsed = soundDefinitionSchema.safeParse(definition);
    assert.ok(parsed.success, `${from} no longer parses: ${parsed.error?.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")}. ${WHY}`);
  }
});
