import { cacheLife } from "next/cache";

import { STATIC_CATALOG, fetchCatalog } from "@/lib/agent/models";
import type { ModelCatalog } from "@/lib/agent/models";

async function modelCatalog(): Promise<ModelCatalog> {
  "use cache";
  try {
    const catalog = await fetchCatalog();
    cacheLife("hours");
    return catalog;
  } catch (error) {
    // oxlint-disable-next-line no-console
    console.error("[models]", error);
    cacheLife("minutes");
    return STATIC_CATALOG;
  }
}

export async function GET() {
  return Response.json(await modelCatalog());
}
