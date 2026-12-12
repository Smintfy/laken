"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithToolCalls } from "ai";
import { useRef, useState } from "react";

import { type StudioToolCall, createToolRunner, hostWhile } from "@/lib/agent/execute";
import { dropOldPreviews } from "@/lib/agent/messages";
import type { StudioUIMessage } from "@/lib/agent/tools";
import type { StudioStore } from "@/lib/studio/store";

/** The route answers configuration problems with `{ error }` JSON; everything else is plain text. */
export function chatErrorText(error: Error): string {
  try {
    const body: unknown = JSON.parse(error.message);
    if (typeof body === "object" && body !== null && "error" in body && typeof body.error === "string") return body.error;
  } catch {
    // Not JSON: the message is already readable.
  }
  return error.message;
}

/**
 * The conversation with Claude. Claude's tool calls arrive here and run in this browser against
 * the studio; once every call of a step has its output, the chat sends them back by itself.
 */
export function useStudioChat(studio: StudioStore) {
  const [transport] = useState(
    () =>
      new DefaultChatTransport<StudioUIMessage>({
        api: "/api/chat",
        // The chat keeps every preview for its own display; the request carries only the recent ones.
        prepareSendMessagesRequest: ({ messages }) => ({ body: { messages: dropOldPreviews(messages) } }),
      }),
  );
  /** Counts conversations, so a tool that finishes after "New chat" can tell it is orphaned. */
  const conversation = useRef(0);
  const runner = useRef<{ conversation: number; run: ReturnType<typeof createToolRunner> } | null>(null);

  /** One queue of tool calls per conversation, cut off from the studio when the conversation ends. */
  function runTool(call: StudioToolCall) {
    const mine = conversation.current;
    if (runner.current?.conversation !== mine)
      runner.current = { conversation: mine, run: createToolRunner(hostWhile(studio.host, () => conversation.current === mine)) };
    return runner.current.run(call);
  }

  const chat = useChat<StudioUIMessage>({
    transport,
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
    async onToolCall({ toolCall }) {
      if (toolCall.dynamic) return;
      const { toolCallId } = toolCall;
      const mine = conversation.current;
      const outcome = await runTool({ toolName: toolCall.toolName, input: toolCall.input } as StudioToolCall);
      if (mine !== conversation.current) return;
      // Not awaited: addToolOutput waits for the stream that is delivering this very call.
      if (outcome.ok) void chat.addToolOutput({ tool: outcome.toolName, toolCallId, output: outcome.output } as Parameters<typeof chat.addToolOutput>[0]);
      else void chat.addToolOutput({ tool: outcome.toolName, toolCallId, state: "output-error", errorText: outcome.errorText });
    },
  });

  return {
    messages: chat.messages,
    /** "submitted" and "streaming" mean Claude is working. */
    status: chat.status,
    error: chat.error ? chatErrorText(chat.error) : null,
    send(text: string) {
      void chat.sendMessage({ text, metadata: studio.artChanged ? { artChanged: true } : undefined });
    },
    stop: chat.stop,
    clearError: chat.clearError,
    /** Start a new conversation. The art file is kept. */
    reset() {
      conversation.current++;
      void chat.stop();
      chat.setMessages([]);
      studio.forgetSeen();
    },
  };
}

export type StudioChat = ReturnType<typeof useStudioChat>;
