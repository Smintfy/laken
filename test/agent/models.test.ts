import { test } from "node:test";
import assert from "node:assert/strict";
import { catalogFrom, effortFor, parseCatalog } from "../../src/lib/agent/models.ts";
import type { EffortChoice } from "../../src/lib/agent/models.ts";

const CLAUDE = { efforts: ["low", "medium", "high", "xhigh", "max"], default: "medium" };

/** OpenRouter's `/models` entries for the four models, trimmed, as it served them, and one model that takes no effort. */
const LISTING = {
  data: [
    {
      id: "deepseek/deepseek-v4.1-flash-1214",
      name: "DeepSeek: DeepSeek V4.1 Flash 1017",
      architecture: { input_modalities: ["text", "image"] },
      supported_parameters: ["reasoning", "reasoning_effort", "tools"],
      reasoning: { mandatory: false, default_enabled: true, supported_efforts: ["max", "high", "low", "none"], default_effort: "high" },
    },
    {
      id: "z-ai/glm-5.3-flash",
      name: "Z.ai: GLM 5.3 Flash",
      architecture: { input_modalities: ["text", "image", "video"] },
      supported_parameters: ["reasoning", "reasoning_effort", "tools"],
      reasoning: { mandatory: true, default_enabled: true, supported_efforts: ["max", "high", "low"], default_effort: "max" },
    },
    {
      id: "openai/gpt-6-luna",
      name: "OpenAI: GPT-6 Luna",
      architecture: { input_modalities: ["file", "image", "text"] },
      supported_parameters: ["reasoning", "reasoning_effort", "tools"],
      reasoning: { mandatory: false, default_enabled: true, supported_efforts: ["max", "xhigh", "high", "medium", "low", "none"], default_effort: "medium" },
    },
    {
      id: "minimax/minimax-m3.1-flash",
      name: "MiniMax: MiniMax M3.1 Flash",
      architecture: { input_modalities: ["text", "image", "video"] },
      supported_parameters: ["reasoning", "reasoning_effort", "tools"],
      reasoning: { mandatory: true, supported_efforts: ["max", "xhigh", "high", "medium", "low"], default_effort: "max" },
    },
    {
      id: "scaledown/toolcall:free",
      name: "ScaleDown: Toolcall (free)",
      architecture: { input_modalities: ["text"] },
      supported_parameters: ["tools"],
    },
  ],
};

const CATALOG = {
  claude: CLAUDE,
  "deepseek/deepseek-v4.1-flash-1214": { efforts: ["low", "high", "max"], default: "high" },
  "z-ai/glm-5.3-flash": { efforts: ["low", "high", "max"], default: "max" },
  "openai/gpt-6-luna": { efforts: ["low", "medium", "high", "xhigh", "max"], default: "medium" },
  "minimax/minimax-m3.1-flash": { efforts: ["low", "medium", "high", "xhigh", "max"], default: "max" },
};

test("OpenRouter's listing gives each model the efforts it lists, least to most, without none, at its default", () => {
  assert.deepEqual(catalogFrom(LISTING), CATALOG);
});

test("the catalog the models route sends parses back in the browser, and one that leaves out a model, or lists an unknown effort or none, is refused", async () => {
  assert.deepEqual(parseCatalog(await Response.json(catalogFrom(LISTING)).json()), CATALOG);
  const { claude: _, ...withoutClaude } = CATALOG;
  assert.throws(() => parseCatalog(withoutClaude), /"claude"[\s\S]*Invalid input: expected object, received undefined/);
  assert.throws(() => parseCatalog({ ...CATALOG, "z-ai/glm-5.3-flash": { efforts: ["turbo"], default: "turbo" } }), /"efforts",\s+0\s+\],\s+"message": "Invalid option/);
  assert.throws(() => parseCatalog({ ...CATALOG, "z-ai/glm-5.3-flash": { efforts: [], default: "low" } }), /"efforts",\s+0\s+\],\s+"message": "Invalid option/);
});

const luna = (reasoning: unknown) => catalogFrom({ data: [{ id: "openai/gpt-6-luna", reasoning }] })["openai/gpt-6-luna"];

test("a model's efforts: all of them when the listing accepts any, none when it takes no effort or only none", () => {
  assert.deepEqual(luna({ supported_efforts: null, default_effort: "high" }), { efforts: ["minimal", "low", "medium", "high", "xhigh", "max"], default: "high" });
  assert.equal(luna(null), null);
  assert.equal(luna(undefined), null);
  assert.equal(luna({ default_effort: "high" }), null);
  assert.equal(luna({ supported_efforts: ["none"], default_effort: "none" }), null);
  assert.deepEqual(luna({ supported_efforts: ["turbo", "low"] }), { efforts: ["low"], default: "low" });
});

test("a default the model does not offer falls to its least effort", () => {
  assert.deepEqual(luna({ supported_efforts: ["high", "low", "none"], default_effort: "none" }), { efforts: ["low", "high"], default: "low" });
});

test("a model missing from the listing offers no choice, Claude keeps its own, and a body that is not a listing throws", () => {
  assert.deepEqual(catalogFrom({ data: [LISTING.data[0]] }), {
    claude: CLAUDE,
    "deepseek/deepseek-v4.1-flash-1214": { efforts: ["low", "high", "max"], default: "high" },
    "z-ai/glm-5.3-flash": null,
    "openai/gpt-6-luna": null,
    "minimax/minimax-m3.1-flash": null,
  });
  assert.throws(() => catalogFrom({ models: [] }), /expected array, received undefined/);
  assert.throws(() => catalogFrom("<html>"), /expected object, received string/);
});

test("a prompt runs at the effort it wants when the model offers it, else at the model's default, and at none when it offers no choice", () => {
  const deepseek: EffortChoice = { efforts: ["low", "high", "max"], default: "high" };
  assert.equal(effortFor(deepseek, "max"), "max");
  assert.equal(effortFor(deepseek, "xhigh"), "high");
  assert.equal(effortFor(null, "xhigh"), undefined);
});
