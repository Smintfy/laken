import type { ChatTransport, UIMessageChunk } from "ai";
import type { ReferenceImage, StudioUIMessage } from "../../src/lib/agent/tools.ts";
import { createBoard } from "../../src/lib/board/board.ts";
import { agentBoard } from "../../src/lib/board/agent-board.ts";
import type { NodeId } from "../../src/lib/board/doc.ts";
import { inProcessClient } from "../engine/support/in-process.ts";

export const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
export const until = async (done: () => boolean) => { for (let i = 0; !done(); i++) { if (i > 500) { throw new Error("timed out"); } await pause(2); } };

/** One answer of the chat route: the chunks of a stream, a request that fails, or a stream that never ends. */
export type Reply = Array<UIMessageChunk> | Error | "hang";

export const writeArt = (source: string): Array<UIMessageChunk> => [
  { type: "start" },
  { type: "start-step" },
  { type: "tool-input-available", toolCallId: "call-1", toolName: "write_art", input: { source, view: ["slime"] } },
  { type: "finish-step" },
  { type: "finish", finishReason: "tool-calls" },
];

export const say = (text: string): Array<UIMessageChunk> => [
  { type: "start" },
  { type: "start-step" },
  { type: "text-start", id: "t" },
  { type: "text-delta", id: "t", delta: text },
  { type: "text-end", id: "t" },
  { type: "finish-step" },
  { type: "finish", finishReason: "stop" },
];

/** A chat route that answers each request with the next reply. It keeps the messages each request carried; `aborted` resolves when a reply that hangs is cancelled. */
export function scripted(...replies: Array<Reply>) {
  const requests: Array<Array<StudioUIMessage>> = [];
  const aborted = Promise.withResolvers<void>();
  const transport: ChatTransport<StudioUIMessage> = {
    sendMessages: async ({ messages, abortSignal }) => {
      requests.push(structuredClone(messages));
      const reply = replies.shift() ?? new Error("no more replies");
      if (reply instanceof Error) { throw reply; }
      return new ReadableStream<UIMessageChunk>({
        start(controller) {
          if (reply === "hang") {
            abortSignal?.addEventListener("abort", () => {
              controller.error(new DOMException("aborted", "AbortError"));
              aborted.resolve();
            });
            return;
          }
          for (const chunk of reply) { controller.enqueue(chunk); }
          controller.close();
        },
      });
    },
    reconnectToStream: async () => null,
  };
  return { transport, requests, aborted: aborted.promise };
}

/** What the board reads as the pixels of any reference: one red art pixel on gray, enlarged 8 times. */
const TRACED = { w: 24, h: 24, data: Uint8ClampedArray.from({ length: 24 * 24 * 4 }, (_, i) => { const x = (i >> 2) % 24, y = (i >> 2) / 24; return i % 4 === 3 ? 255 : x >= 8 && x < 16 && y >= 8 && y < 16 ? [226, 88, 94][i % 4] : 100; }) };

export const CAT: ReferenceImage = { source: "https://example.com/cat.png", w: 32, h: 32, scale: 24, mediaType: "image/png", data: "iVBORw0KGgo=" };

/** A loaded board in memory, with the engine in this process and Claude answering with `replies`. */
export async function setup(...replies: Array<Reply>) {
  const { transport, requests, aborted } = scripted(...replies);
  const fetched: Array<string> = [];
  const fetchImage = async (url: string) => {
    fetched.push(url);
    return CAT;
  };
  const board = agentBoard(createBoard({ storage: { load: async () => null, write: async () => {} }, client: inProcessClient().client, transport, images: { fetch: fetchImage, pixels: async () => TRACED }, lingerMs: 0 }));
  await until(() => board.store.getSnapshot().ready);
  /** The art node `id` as the board holds it now; undefined once removed. */
  const node = (id: NodeId) => {
    const found = board.store.getSnapshot().doc.nodes[id];
    if (found?.kind === "style") { throw new Error(`node ${id} is a style node`); }
    return found;
  };
  return { ...board, requests, aborted, node, fetched };
}
