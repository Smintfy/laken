import { type AnthropicLanguageModelOptions, anthropic } from "@ai-sdk/anthropic";
import { convertToModelMessages, createUIMessageStreamResponse, streamText, toUIMessageStream } from "ai";

import { AGENT, MAX_REQUEST_BYTES } from "@/lib/agent/config";
import { dropOldPreviews, parseStudioMessages, withStudioNotes } from "@/lib/agent/messages";
import { systemPrompt } from "@/lib/agent/prompt";
import { type StudioMetadata, type StudioUIMessage, studioTools } from "@/lib/agent/tools";

// One request is one step of Claude's loop: the tools run in the browser, which then calls back.
export const maxDuration = 300;

const cached = { anthropic: { cacheControl: { type: "ephemeral" } } } as const;
const instructions = { role: "system", content: systemPrompt(), providerOptions: cached } as const;

function describeError(error: unknown): string {
  console.error("[chat]", error);
  return error instanceof Error ? error.message : String(error);
}

export async function POST(request: Request) {
  if (!process.env.ANTHROPIC_API_KEY)
    return Response.json({ error: "Claude is not configured. Add ANTHROPIC_API_KEY to .env.local." }, { status: 503 });

  const text = await request.text();
  if (text.length > MAX_REQUEST_BYTES)
    return Response.json({ error: "This conversation has grown too large to send. Start a new chat; the art file is kept." }, { status: 413 });

  let messages: StudioUIMessage[];
  try {
    const body: { messages?: unknown } = JSON.parse(text);
    messages = await parseStudioMessages(body.messages);
  } catch (error) {
    return Response.json({ error: `Invalid chat request: ${error instanceof Error ? error.message : String(error)}` }, { status: 400 });
  }

  const history = await convertToModelMessages(withStudioNotes(dropOldPreviews(messages)), { tools: studioTools });
  // Cache the conversation up to its newest message, so each step of a long loop rereads the rest cheaply.
  const last = history.at(-1);
  if (last) last.providerOptions = { ...last.providerOptions, ...cached };

  const result = streamText({
    model: anthropic(process.env.LAKEN_MODEL ?? AGENT.model),
    instructions,
    messages: history,
    tools: studioTools,
    maxOutputTokens: AGENT.maxOutputTokens,
    providerOptions: {
      anthropic: {
        effort: AGENT.effort,
        // A summary gives the chat something to show while Claude plans. drop_block keeps an old
        // conversation usable after the prompt or tools change, at the cost of rethinking.
        thinking: { type: "adaptive", display: "summarized", blockBinding: { prefixMismatchBehavior: "drop_block" } },
        fallbacks: "default",
      } satisfies AnthropicLanguageModelOptions,
    },
  });

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: result.stream,
      onError: describeError,
      redactToolErrors: false,
      messageMetadata: ({ part }): StudioMetadata | undefined =>
        part.type === "finish-step"
          ? {
              usage: {
                input: part.usage.inputTokens ?? 0,
                output: part.usage.outputTokens ?? 0,
                cacheRead: part.usage.inputTokenDetails?.cacheReadTokens ?? 0,
                cacheWrite: part.usage.inputTokenDetails?.cacheWriteTokens ?? 0,
              },
            }
          : undefined,
    }),
  });
}
