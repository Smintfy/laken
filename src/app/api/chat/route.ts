import { createUIMessageStreamResponse } from "ai";

import { MAX_REQUEST_BYTES, NODE_HEADER } from "@/lib/agent/config";
import { ChatStepError, chatStep } from "@/lib/agent/chat-step";

// One request is one step of the model's loop: the tools run in the browser, which then calls back.
export const maxDuration = 300;

export async function POST(request: Request) {
  const text = await request.text();
  if (text.length > MAX_REQUEST_BYTES) {
    return Response.json({ error: "This conversation has grown too large to send. Duplicate the node to start a fresh conversation from its art." }, { status: 413 });
  }

  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch (error) {
    return Response.json({ error: `Invalid chat request: ${error instanceof Error ? error.message : String(error)}` }, { status: 400 });
  }

  try {
    const messages = typeof body === "object" && body !== null && "messages" in body ? body.messages : undefined;
    const stream = await chatStep(messages, { node: request.headers.get(NODE_HEADER) ?? "no-node", signal: request.signal });
    return createUIMessageStreamResponse({ stream });
  } catch (error) {
    if (error instanceof ChatStepError) { return Response.json({ error: error.message }, { status: error.status }); }
    throw error;
  }
}
