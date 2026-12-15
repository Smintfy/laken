import { cacheLife } from "next/cache";

import { STATIC_CATALOG, catalogFrom } from "@/lib/agent/models";
import type { ModelCatalog } from "@/lib/agent/models";

/** OpenRouter's public listing of its models: no key needed. */
const LISTING = "https://openrouter.ai/api/v1/models";

/** The efforts each model offers, from OpenRouter's listing. When it cannot be read, only Claude's, and another try soon. */
async function modelCatalog(): Promise<ModelCatalog> {
  "use cache";
  try {
    const response = await fetch(LISTING);
    if (!response.ok) { throw new Error(`${LISTING} answered ${response.status}`); }
    const catalog = catalogFrom(await response.json());
    cacheLife("hours");
    return catalog;
  } catch (error) {
    // oxlint-disable-next-line no-console -- the composer falls back to Claude's efforts; the server log keeps the cause
    console.error("[models]", error);
    cacheLife("minutes");
    return STATIC_CATALOG;
  }
}

export async function GET() {
  return Response.json(await modelCatalog());
}
