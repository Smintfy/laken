import type { ChatTransport, UIMessageChunk } from "ai";
import type { ReferenceImage, StudioUIMessage } from "../../src/lib/agent/tools.ts";
import { createBoard } from "../../src/lib/board/board.ts";
import { agentBoard } from "../../src/lib/board/agent-board.ts";
import type { NodeId } from "../../src/lib/board/doc.ts";
import { inProcessClient } from "../support/in-process.ts";
import { standInRenderer } from "../support/sound-stand-in.ts";

export const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
export const until = async (done: () => boolean) => { for (let i = 0; !done(); i++) { if (i > 500) { throw new Error("timed out"); } await pause(2); } };

export type Reply = Array<UIMessageChunk> | Error | "hang";

export const writeArt = (source: string): Array<UIMessageChunk> => [
  { type: "start" },
  { type: "start-step" },
  { type: "tool-input-available", toolCallId: "call-1", toolName: "write_art", input: { source, view: ["slime"] } },
  { type: "finish-step" },
  { type: "finish", finishReason: "tool-calls" },
];

export const callTool = (toolName: string, input: unknown, toolCallId = "call-1"): Array<UIMessageChunk> => [
  { type: "start" },
  { type: "start-step" },
  { type: "tool-input-available", toolCallId, toolName, input },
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

export function scripted(...replies: Array<Reply>) {
  const requests: Array<Array<StudioUIMessage>> = [];
  const asks: Array<unknown> = [];
  const aborted = Promise.withResolvers<void>();
  const transport: ChatTransport<StudioUIMessage> = {
    sendMessages: async ({ messages, abortSignal, body }) => {
      requests.push(structuredClone(messages));
      asks.push(body !== undefined && "ask" in body ? body.ask : undefined);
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
  return { transport, requests, asks, aborted: aborted.promise };
}

const TRACED = { w: 24, h: 24, data: Uint8ClampedArray.from({ length: 24 * 24 * 4 }, (_, i) => { const x = (i >> 2) % 24, y = (i >> 2) / 24; return i % 4 === 3 ? 255 : x >= 8 && x < 16 && y >= 8 && y < 16 ? [226, 88, 94][i % 4] : 100; }) };

export const CAT: ReferenceImage = { source: "https://example.com/cat.png", w: 32, h: 32, scale: 24, mediaType: "image/png", data: "iVBORw0KGgo=" };

export async function setup(...replies: Array<Reply>) {
  const { transport, requests, asks, aborted } = scripted(...replies);
  const fetched: Array<string> = [];
  const fetchImage = async (url: string) => {
    fetched.push(url);
    return CAT;
  };
  const board = agentBoard(createBoard({ storage: { load: async () => null, write: async () => {} }, client: inProcessClient().client, renderer: standInRenderer().renderer, transport, images: { fetch: fetchImage, pixels: async () => TRACED }, lingerMs: 0 }));
  await until(() => board.store.getSnapshot().ready);
  const node = (id: NodeId) => {
    const found = board.store.getSnapshot().doc.nodes[id];
    if (found !== undefined && found.kind !== "art") { throw new Error(`node ${id} is a ${found.kind} node`); }
    return found;
  };
  return { ...board, requests, asks, aborted, node, fetched };
}
