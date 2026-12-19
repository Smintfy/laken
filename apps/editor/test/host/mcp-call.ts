import { z } from "zod";
import { toNodeId } from "../../src/lib/board/doc.ts";
import type { NodeId } from "../../src/lib/board/doc.ts";
import { steerResultSchema } from "../../src/lib/steer/contract.ts";
import type { SteerResult } from "../../src/lib/steer/contract.ts";
import type { Host } from "../../src/host/host.ts";
import { sseData } from "../steer/sse.ts";

export async function call(host: Host, name: string, args: object): Promise<{ error: boolean; content: Array<string> }> {
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  const response = await host.fetch(new Request("http://laken.test/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body }));
  if (!response.body) { throw new Error("the response has no body"); }
  const first = await sseData(response.body).next();
  const data = first.done === true ? "null" : first.value;
  const { content, isError = false }: SteerResult = steerResultSchema.parse(z.object({ result: z.unknown() }).parse(JSON.parse(data)).result);
  return { error: isError, content: content.map((c) => (c.type === "text" ? c.text : `${c.mimeType} ${c.data.slice(0, 11)}`)) };
}

export const idsIn = (text: string): Array<NodeId> => [...text.matchAll(/[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}/g)].map((match) => toNodeId(match[0]));
