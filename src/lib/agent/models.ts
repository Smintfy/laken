// The models a prompt can be sent to, and the reasoning efforts each offers. The browser loads this
// module, so it names providers but imports none.
import { z } from "zod";
import { AGENT, EFFORTS } from "./config.ts";
import type { Effort } from "./config.ts";

/** In the order the model menu groups them, with the name it gives each. */
export const PROVIDERS = [
  { id: "anthropic", label: "Anthropic" },
  { id: "openrouter", label: "OpenRouter" },
] as const;
export type Provider = (typeof PROVIDERS)[number]["id"];

/**
 * Claude's key stays "claude" whatever model LAKEN_MODEL names, so moving to a newer Claude never
 * leaves stored prompts naming a model that is gone. The others are keyed by their OpenRouter ids.
 */
export const MODELS = {
  claude: { label: "Claude Opus 5.5", provider: "anthropic" },
  "deepseek/deepseek-v4.1-flash-1214": { label: "DeepSeek V4.1 Flash", provider: "openrouter" },
  "z-ai/glm-5.3-flash": { label: "GLM 5.3 Flash", provider: "openrouter" },
  "openai/gpt-6-luna": { label: "GPT-6 Luna", provider: "openrouter" },
  "minimax/minimax-m3.1-flash": { label: "MiniMax M3.1 Flash", provider: "openrouter" },
} as const satisfies Record<string, { label: string; provider: Provider }>;

export type ModelId = keyof typeof MODELS;
export const DEFAULT_MODEL: ModelId = "claude";

export function isModelId(value: string): value is ModelId {
  return Object.hasOwn(MODELS, value);
}

/** The models in the order the menu lists them. */
export const MODEL_IDS: ReadonlyArray<ModelId> = Object.keys(MODELS).filter(isModelId);

/**
 * The efforts a model offers, least to most, and the one it runs at when the prompt wants one it
 * does not offer. Null: the model offers no choice and runs at its own default.
 */
export type EffortChoice = { efforts: readonly [Effort, ...Array<Effort>]; default: Effort } | null;
export type ModelCatalog = Record<ModelId, EffortChoice>;

/** What is known before OpenRouter's listing loads: Claude's efforts are fixed; the others offer none yet. */
export const STATIC_CATALOG: ModelCatalog = {
  claude: { efforts: AGENT.efforts, default: AGENT.effort },
  "deepseek/deepseek-v4.1-flash-1214": null,
  "z-ai/glm-5.3-flash": null,
  "openai/gpt-6-luna": null,
  "minimax/minimax-m3.1-flash": null,
};

/** OpenRouter's model listing, only the fields Laken reads. */
const listing = z.object({
  data: z.array(z.object({
    id: z.string(),
    reasoning: z.object({
      /** Null: every effort is accepted. Absent: the model takes no effort. Holds "none", which Laken never offers. */
      supported_efforts: z.array(z.string()).nullish(),
      default_effort: z.string().nullish(),
    }).nullish(),
  })),
});
type Reasoning = z.infer<typeof listing>["data"][number]["reasoning"];

function choiceFrom(reasoning: Reasoning): EffortChoice {
  const supported = reasoning?.supported_efforts;
  if (supported === undefined) { return null; }
  const [first, ...rest] = EFFORTS.filter((effort) => supported === null || supported.includes(effort));
  if (first === undefined) { return null; }
  const efforts: readonly [Effort, ...Array<Effort>] = [first, ...rest];
  return { efforts, default: efforts.find((effort) => effort === reasoning?.default_effort) ?? first };
}

/** OpenRouter's public listing of its models: no key needed. */
const LISTING = "https://openrouter.ai/api/v1/models";

/** The efforts each model offers, read from OpenRouter's listing. Throws when it cannot be read. */
export async function fetchCatalog(): Promise<ModelCatalog> {
  const response = await fetch(LISTING);
  if (!response.ok) { throw new Error(`${LISTING} answered ${response.status}`); }
  return catalogFrom(await response.json());
}

/** The catalog from the raw JSON of OpenRouter's `/models`. Throws when it is not a listing. */
export function catalogFrom(body: unknown): ModelCatalog {
  const catalog = { ...STATIC_CATALOG };
  for (const { id, reasoning } of listing.parse(body).data) {
    if (isModelId(id) && MODELS[id].provider === "openrouter") { catalog[id] = choiceFrom(reasoning); }
  }
  return catalog;
}

const effort = z.enum(EFFORTS);
const catalogBody = z.record(z.enum(MODEL_IDS), z.object({ efforts: z.tuple([effort], effort), default: effort }).nullable());

/** The catalog as the models route sent it. Throws when it does not name every model. */
export function parseCatalog(body: unknown): ModelCatalog {
  return catalogBody.parse(body);
}

/**
 * The effort a prompt runs at: the one wanted when the model offers it, else the model's default.
 * The draft keeps the wanted one, so a pick comes back after a switch to a model that lacks it and back.
 */
export function effortFor(choice: EffortChoice, wanted: Effort): Effort | undefined {
  if (choice === null) { return undefined; }
  return choice.efforts.includes(wanted) ? wanted : choice.default;
}
