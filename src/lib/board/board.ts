// The one place the board's parts are put together.
import type { ChatTransport } from "ai";
import type { FetchImage } from "../agent/execute.ts";
import { fetchReference } from "../agent/reference.ts";
import type { StudioUIMessage } from "../agent/tools.ts";
import type { EngineClientApi } from "../engine/runtime/client.ts";
import { Runs, studioTransport } from "./runs.ts";
import type { BoardStorage } from "./storage.ts";
import { BoardStore } from "./store.ts";
import { Studios } from "./studios.ts";

export function createBoard({ storage, client, transport = studioTransport(), fetchImage = fetchReference, lingerMs }: {
  storage: BoardStorage;
  client: EngineClientApi;
  /** Where Claude is reached. The chat route by default. */
  transport?: ChatTransport<StudioUIMessage>;
  /** How Claude's fetch_image tool gets an image. Through the studio's server by default. */
  fetchImage?: FetchImage;
  /** How long a studio no one holds stays alive. */
  lingerMs?: number;
}) {
  const store = new BoardStore(storage);
  const studios = new Studios(store, client, lingerMs);
  const runs = new Runs(store, studios, transport, fetchImage);
  return { store, studios, runs };
}

export type Board = ReturnType<typeof createBoard>;
