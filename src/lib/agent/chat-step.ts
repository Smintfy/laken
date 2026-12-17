// One step of the model's loop: a conversation in, the model's answer as a UI message stream out.
// The tools run where the chat runs, which then calls again with their results. Server only.
import { anthropic } from "@ai-sdk/anthropic";
import type { AnthropicLanguageModelOptions } from "@ai-sdk/anthropic";
import { openrouter } from "@openrouter/ai-sdk-provider";
import { convertToModelMessages, streamText, toUIMessageStream, tool } from "ai";
import type { ChatTransport, LanguageModel, ModelMessage, TextStreamPart, ToolSet, UIMessageChunk } from "ai";
import { z } from "zod";
import { AGENT, WEB_SEARCHES } from "./config.ts";
import { dropOldImages, parseStudioMessages, promptEffort, promptModel, referenceContent, withSearchesAsText, withStudioNotes } from "./messages.ts";
import { MODELS } from "./models.ts";
import type { ModelId, Provider } from "./models.ts";
import { systemPrompt } from "./prompt.ts";
import { studioTools } from "./tools.ts";
import type { StudioMetadata, StudioUIMessage } from "./tools.ts";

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

/**
 * How long a step waits on the model: from its response to its first output, then between two
 * outputs. Thinking counts as output, and high effort can think a long while between summaries, so
 * these are generous. They turn a stream that hangs into a failure the chat shows; they do not limit
 * how long a step that keeps answering may take. A response that never starts is not theirs: fetch
 * gives up on it after 5 minutes, and with the AI SDK's two retries the step fails after 15.
 */
const TIME_LIMIT = { firstChunkMs: 180_000, chunkMs: 120_000 } as const;

const minutes = (ms: number) => `${ms / 60_000} minutes`;

/** What the chat shows when the time limit ends a step, by whether the model had sent anything. */
function stalled(heard: boolean): string {
  return heard
    ? `The model went quiet for ${minutes(TIME_LIMIT.chunkMs)} in the middle of its answer, so Laken stopped waiting. Send the prompt again.`
    : `The model sent nothing for ${minutes(TIME_LIMIT.firstChunkMs)}, so Laken stopped waiting. Send the prompt again.`;
}

/** What the AI SDK's time limit counts as output from the model. Thinking counts; pings and empty deltas do not. */
function isOutput(chunk: TextStreamPart<ToolSet>): boolean {
  switch (chunk.type) {
    case "text-delta":
    case "reasoning-delta":
      return chunk.text !== "";
    case "tool-input-delta":
      return chunk.delta !== "";
    case "tool-call":
      return true;
    default:
      return false;
  }
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

/**
 * A line in the server log when a step starts, at its first output, and when it ends, under the
 * start of its node's id. A stream that never ends shows as a start with no end.
 */
function stepLog(node: string, model: ModelId, effort: string | undefined) {
  const start = performance.now();
  let first: number | null = null;
  let last = 0;
  let gap = 0;
  let ended = false;
  // oxlint-disable-next-line no-console -- the dev server's log is where a run that hangs can be traced
  const say = (text: string) => console.info(`[chat] ${node.slice(0, 8)} ${text}`);
  say(`start ${model}${effort === undefined ? "" : ` at ${effort}`}`);
  return {
    /** Whether the model has sent any output yet. */
    get heard() {
      return first !== null;
    },
    chunk(chunk: TextStreamPart<ToolSet>) {
      if (!isOutput(chunk)) { return; }
      const at = performance.now() - start;
      if (first === null) {
        first = at;
        say(`first output after ${seconds(at)}`);
      } else {
        gap = Math.max(gap, at - last);
      }
      last = at;
    },
    /** Only the first end counts: a caller that goes away after the stream ended is not news. */
    end(how: string) {
      if (ended) { return; }
      ended = true;
      say(`${how} after ${seconds(performance.now() - start)}; first output ${first === null ? "never" : `after ${seconds(first)}`}, longest gap ${seconds(gap)}`);
    },
  };
}

function describeError(error: unknown): string {
  // oxlint-disable-next-line no-console -- the server log keeps the whole error; the chat gets only its message
  console.error("[chat]", error);
  return error instanceof Error ? error.message : String(error);
}

/** A step that never reached the model: a conversation that does not parse, or a provider with no key. */
export class ChatStepError extends Error {
  readonly status: 400 | 503;
  constructor(status: 400 | 503, message: string) {
    super(message);
    this.name = "ChatStepError";
    this.status = status;
  }
}

export interface StepOptions {
  /** The node the chat draws, for the server log. */
  node: string;
  /** Ends the step and the model's stream under it. */
  signal: AbortSignal;
  /** Stands in for the provider's model, so tests make no paid calls. */
  languageModel?: LanguageModel;
}

/**
 * One step for `raw`, a conversation that is checked here, as it may come from a tab or a project
 * file. Throws ChatStepError before reaching the model.
 */
export async function chatStep(raw: unknown, { node, signal, languageModel }: StepOptions): Promise<ReadableStream<UIMessageChunk>> {
  let messages: Array<StudioUIMessage>;
  try {
    messages = await parseStudioMessages(raw);
  } catch (error) {
    throw new ChatStepError(400, `Invalid chat request: ${error instanceof Error ? error.message : String(error)}`);
  }

  const model = promptModel(messages);
  const provider = PROVIDERS[MODELS[model].provider];
  if (languageModel === undefined && !process.env[provider.key]) { throw new ChatStepError(503, provider.missing); }

  const log = stepLog(node, model, promptEffort(messages));
  signal.addEventListener("abort", () => log.end("caller closed"), { once: true });
  const call = await provider.call(model, messages);
  const result = streamText({
    ...call,
    ...(languageModel !== undefined && { model: languageModel }),
    instructions,
    maxOutputTokens: AGENT.maxOutputTokens,
    // Stopping the chat ends the step, but not the model's stream under it without this.
    abortSignal: signal,
    timeout: TIME_LIMIT,
    onChunk: ({ chunk }) => log.chunk(chunk),
    onEnd: ({ finishReason }) => log.end(`end (${finishReason})`),
    onAbort: ({ reason }) => log.end(signal.aborted ? "caller closed" : `aborted (${reason instanceof Error ? reason.message : String(reason)})`),
    onError: ({ error }) => log.end(`error (${error instanceof Error ? error.message : String(error)})`),
  });

  const chunks = toUIMessageStream({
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
  }).getReader();
  // The time limit ends the stream with an abort, which the chat takes for the end of a turn. An
  // error fails the run with a reason. An abort the caller asked for stays an abort. Not a
  // pipeThrough: when the caller cancels, Node's pipe leaves a rejected write unhandled.
  return new ReadableStream<UIMessageChunk>({
    pull: async (controller) => {
      const { done, value } = await chunks.read();
      if (done) { controller.close(); }
      else { controller.enqueue(value.type === "abort" && !signal.aborted ? { type: "error", errorText: stalled(log.heard) } : value); }
    },
    cancel: (reason) => chunks.cancel(reason),
  });
}

/** A chat transport that runs each step in this process, for a chat the server holds. */
export function inProcessTransport(languageModel?: LanguageModel): ChatTransport<StudioUIMessage> {
  return {
    sendMessages: ({ chatId, messages, abortSignal }) => chatStep(dropOldImages(messages), { node: chatId, signal: abortSignal ?? new AbortController().signal, languageModel }),
    reconnectToStream: async () => null,
  };
}
