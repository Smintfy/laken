// The one place the board's parts are put together.
import type { ChatTransport } from "ai";
import type { ImageAccess } from "../agent/execute.ts";
import type { StudioUIMessage } from "../agent/tools.ts";
import type { EngineClientApi } from "../engine/runtime/client.ts";
import { Runs } from "./runs.ts";
import type { BoardStorage } from "./storage.ts";
import { BoardStore } from "./store.ts";
import { Studios } from "./studios.ts";

export function createBoard({ storage, client, transport, images, lingerMs }: {
  storage: BoardStorage;
  client: EngineClientApi;
  /** Where the model is reached. */
  transport: ChatTransport<StudioUIMessage>;
  /** How the model's tools get an image from the web and read the pixels of one. */
  images: ImageAccess;
  /** How long a studio no one holds stays alive. */
  lingerMs?: number;
}) {
  const store = new BoardStore(storage);
  const studios = new Studios(store, client, lingerMs);
  const runs = new Runs(store, studios, transport, images);
  return { store, studios, runs, client };
}

export type Board = ReturnType<typeof createBoard>;
