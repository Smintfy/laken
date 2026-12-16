// The one place the board's parts are put together.
import type { ChatTransport } from "ai";
import type { ImageAccess } from "../agent/execute.ts";
import { fetchReference, referencePixels } from "../agent/reference.ts";
import type { StudioUIMessage } from "../agent/tools.ts";
import type { EngineClientApi } from "../engine/runtime/client.ts";
import { Runs, studioTransport } from "./runs.ts";
import type { BoardStorage } from "./storage.ts";
import { BoardStore } from "./store.ts";
import { Studios } from "./studios.ts";

export function createBoard({ storage, client, transport = studioTransport(), images = { fetch: fetchReference, pixels: referencePixels }, lingerMs }: {
  storage: BoardStorage;
  client: EngineClientApi;
  /** Where Claude is reached. The chat route by default. */
  transport?: ChatTransport<StudioUIMessage>;
  /** How Claude's tools get an image from the web and read the pixels of one. Through the studio's server and the browser by default. */
  images?: ImageAccess;
  /** How long a studio no one holds stays alive. */
  lingerMs?: number;
}) {
  const store = new BoardStore(storage);
  const studios = new Studios(store, client, lingerMs);
  const runs = new Runs(store, studios, transport, images);
  return { store, studios, runs, client };
}

export type Board = ReturnType<typeof createBoard>;
