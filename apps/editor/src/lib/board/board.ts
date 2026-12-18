import type { ChatTransport } from "ai";
import type { EngineClientApi } from "@laken/engine/runtime/client";
import type { ImageAccess } from "../agent/execute.ts";
import type { StudioUIMessage } from "../agent/tools.ts";
import { ColorCounts } from "./color-counts.ts";
import { Runs } from "./runs.ts";
import type { BoardStorage } from "./storage.ts";
import { BoardStore } from "./store.ts";
import { Studios } from "./studios.ts";

export function createBoard({ storage, client, transport, images, lingerMs }: {
  storage: BoardStorage;
  client: EngineClientApi;
  transport: ChatTransport<StudioUIMessage>;
  images: ImageAccess;
  lingerMs?: number;
}) {
  const store = new BoardStore(storage);
  const studios = new Studios(store, client, lingerMs);
  const runs = new Runs(store, studios, transport, images);
  return { store, studios, runs, colorCounts: new ColorCounts(store, client), client };
}

export type Board = ReturnType<typeof createBoard>;
