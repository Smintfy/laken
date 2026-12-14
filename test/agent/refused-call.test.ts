import { test } from "node:test";
import assert from "node:assert/strict";
import { convertToModelMessages, readUIMessageStream, streamText, toUIMessageStream } from "ai";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { parseStudioMessages } from "../../src/lib/agent/messages.ts";
import { studioTools } from "../../src/lib/agent/tools.ts";
import type { StudioUIMessage } from "../../src/lib/agent/tools.ts";

const user: StudioUIMessage = { id: "u1", role: "user", parts: [{ type: "text", text: "fix the eye" }] };

/**
 * Claude's reply when its one step is this tool call, as the chat holds it. The Anthropic provider
 * streams a call's input before the call, and the chat then keeps a refused call under the tool's own
 * name; a call that arrives whole becomes a dynamic tool part.
 */
async function replyCalling(toolName: string, input: unknown, streamed: boolean): Promise<StudioUIMessage> {
  const text = JSON.stringify(input);
  const model = new MockLanguageModelV4({
    doStream: async () => ({
      stream: convertArrayToReadableStream([
        { type: "stream-start", warnings: [] },
        ...(streamed ? [{ type: "tool-input-start", id: "call-1", toolName } as const, { type: "tool-input-delta", id: "call-1", delta: text } as const, { type: "tool-input-end", id: "call-1" } as const] : []),
        { type: "tool-call", toolCallId: "call-1", toolName, input: text },
        { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_use" }, usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } } },
      ]),
    }),
  });
  const result = streamText({ model, messages: await convertToModelMessages([user]), tools: studioTools });
  let reply: StudioUIMessage | undefined;
  for await (const message of readUIMessageStream<StudioUIMessage>({ stream: toUIMessageStream({ stream: result.stream, redactToolErrors: false }) })) { reply = message; }
  assert.ok(reply);
  return reply;
}

const ASCII_REFUSAL =
  `AI_InvalidToolInputError: Invalid input for tool ascii_asset: AI_TypeValidationError: Type validation failed: Value: {"name":"slime","region":[0.5,0,4,4]}.\n` +
  `Error message: [\n  {\n    "expected": "int",\n    "format": "safeint",\n    "code": "invalid_type",\n    "path": [\n      "region",\n      0\n    ],\n    "message": "Invalid input: expected int, received number"\n  }\n]`;

const refusals = [
  { toolName: "ascii_asset", input: { name: "slime", region: [0.5, 0, 4, 4] }, errorText: ASCII_REFUSAL },
  {
    toolName: "web_fetch",
    input: { url: "https://example.com/cat" },
    errorText: "AI_NoSuchToolError: Model tried to call unavailable tool 'web_fetch'. Available tools: write_art, edit_art, view_assets, ascii_asset, read_art, fetch_image, trace_reference, web_search.",
  },
];

test("a call the SDK refused (input that breaks the schema, or a tool that does not exist) is sent back, and Claude reads why as its result", async () => {
  for (const { toolName, input, errorText } of refusals) {
    for (const streamed of [true, false]) {
      const reply = await replyCalling(toolName, input, streamed);
      assert.equal(reply.parts.at(-1)?.type, streamed ? `tool-${toolName}` : "dynamic-tool");
      // The chat sends the conversation back as JSON, which leaves out the fields the stream set to undefined.
      const body = JSON.stringify([user, reply]);
      const parsed = await parseStudioMessages(JSON.parse(body));
      const model = await convertToModelMessages(parsed, { tools: studioTools, ignoreIncompleteToolCalls: true });
      assert.deepEqual(model.slice(1), [
        { role: "assistant", content: [{ type: "tool-call", toolCallId: "call-1", toolName, input, providerExecuted: undefined }] },
        { role: "tool", content: [{ type: "tool-result", toolCallId: "call-1", toolName, output: { type: "error-text", value: errorText } }] },
      ], `${toolName}, ${streamed ? "streamed" : "whole"}`);
    }
  }
});

const dynamicReply = (part: object) => [user, { id: "a1", role: "assistant", parts: [{ type: "dynamic-tool", toolName: "web_fetch", toolCallId: "call-1", input: { url: "https://example.com" }, ...part }] }];

test("any other dynamic tool part is still refused: a finished call the studio never ran, or one the provider ran", async () => {
  await assert.rejects(parseStudioMessages(dynamicReply({ state: "output-available", output: "<html>" })), /^Error: assistant messages may not contain a 'dynamic-tool' part$/);
  await assert.rejects(parseStudioMessages(dynamicReply({ state: "output-error", errorText: "failed", providerExecuted: true })), /^Error: assistant messages may not contain a 'dynamic-tool' part$/);
});
