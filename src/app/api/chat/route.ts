import { anthropic } from "@ai-sdk/anthropic";
import type { AnthropicLanguageModelOptions } from "@ai-sdk/anthropic";
import { openrouter } from "@openrouter/ai-sdk-provider";
import { convertToModelMessages, createUIMessageStreamResponse, streamText, toUIMessageStream, tool } from "ai";
import type { LanguageModel, ModelMessage, ToolSet } from "ai";
import { z } from "zod";

import { AGENT, MAX_REQUEST_BYTES, WEB_SEARCHES } from "@/lib/agent/config";
import { dropOldImages, parseStudioMessages, promptEffort, promptModel, referenceContent, withSearchesAsText, withStudioNotes } from "@/lib/agent/messages";
import { MODELS } from "@/lib/agent/models";
import type { ModelId, Provider } from "@/lib/agent/models";
import { systemPrompt } from "@/lib/agent/prompt";
import { studioTools } from "@/lib/agent/tools";
import type { StudioMetadata, StudioUIMessage } from "@/lib/agent/tools";

// One request is one step of Claude's loop: the tools run in the browser, which then calls back.
export const maxDuration = 300;

const cached = { anthropic: { cacheControl: { type: "ephemeral" } } } as const;
const instructions = { role: "system", content: systemPrompt(), providerOptions: cached } as const;

/**
 * OpenRouter's web search, which it runs inside the request. Not the provider's own factory: that
 * puts max_uses where OpenRouter ignores it, and only the one under `parameters` holds.
 */
const openRouterSearch = tool({
  type: "provider",
  id: "openrouter.web_search",
  isProviderExecuted: true,
  args: { parameters: { max_uses: WEB_SEARCHES } },
  inputSchema: z.object({}),
});

/** The conversation as the model reads it, cached up to its newest message so each step of a long loop rereads the rest cheaply. */
async function history(messages: Array<StudioUIMessage>): Promise<Array<ModelMessage>> {
  // A stored turn can end in a tool call with no output: the user stopped it, or the output limit cut it off.
  const model = await convertToModelMessages<StudioUIMessage>(withStudioNotes(dropOldImages(messages)), { tools: studioTools, ignoreIncompleteToolCalls: true, convertDataPart: referenceContent });
  const last = model.at(-1);
  if (last) { last.providerOptions = { ...last.providerOptions, ...cached }; }
  return model;
}

type Call = { model: LanguageModel; messages: Array<ModelMessage>; tools: ToolSet; providerOptions?: ModelMessage["providerOptions"] };

/** Each provider's key, and what it makes of a request: its model, the history as it can read it, its tools and options. */
const PROVIDERS: Record<Provider, { key: string; missing: string; call: (model: ModelId, messages: Array<StudioUIMessage>) => Promise<Call> }> = {
  anthropic: {
    key: "ANTHROPIC_API_KEY",
    missing: "Claude is not configured. Add ANTHROPIC_API_KEY to .env.local.",
    call: async (_model, messages) => {
      const wanted = promptEffort(messages);
      return {
        model: anthropic(process.env.LAKEN_MODEL ?? AGENT.model),
        messages: await history(messages),
        tools: studioTools,
        providerOptions: {
          anthropic: {
            effort: AGENT.efforts.find((effort) => effort === wanted) ?? AGENT.effort,
            // A summary gives the chat something to show while Claude plans. drop_block keeps an old
            // conversation usable after the prompt or tools change, at the cost of rethinking.
            thinking: { type: "adaptive", display: "summarized", blockBinding: { prefixMismatchBehavior: "drop_block" } },
            fallbacks: "default",
          } satisfies AnthropicLanguageModelOptions,
        },
      };
    },
  },
  openrouter: {
    key: "OPENROUTER_API_KEY",
    missing: "OpenRouter is not configured. Add OPENROUTER_API_KEY to .env.local.",
    call: async (model, messages) => {
      const effort = promptEffort(messages);
      return {
        model: openrouter.chat(model),
        messages: await history(withSearchesAsText(messages)),
        tools: { ...studioTools, web_search: openRouterSearch },
        // Not the provider's options type: it lacks max, which OpenRouter takes. With no effort, the model runs at its own default.
        providerOptions: effort === undefined ? undefined : { openrouter: { reasoning: { effort } } },
      };
    },
  },
};

function describeError(error: unknown): string {
  // oxlint-disable-next-line no-console -- the server log keeps the whole error; the client gets only its message
  console.error("[chat]", error);
  return error instanceof Error ? error.message : String(error);
}

export async function POST(request: Request) {
  const text = await request.text();
  if (text.length > MAX_REQUEST_BYTES) {
    return Response.json({ error: "This conversation has grown too large to send. Duplicate the node to start a fresh conversation from its art." }, { status: 413 });
  }

  let messages: Array<StudioUIMessage>;
  try {
    const body: unknown = JSON.parse(text);
    messages = await parseStudioMessages(typeof body === "object" && body !== null && "messages" in body ? body.messages : undefined);
  } catch (error) {
    return Response.json({ error: `Invalid chat request: ${error instanceof Error ? error.message : String(error)}` }, { status: 400 });
  }

  const model = promptModel(messages);
  const provider = PROVIDERS[MODELS[model].provider];
  if (!process.env[provider.key]) { return Response.json({ error: provider.missing }, { status: 503 }); }

  const result = streamText({ ...(await provider.call(model, messages)), instructions, maxOutputTokens: AGENT.maxOutputTokens });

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
