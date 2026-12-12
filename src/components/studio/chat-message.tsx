"use client";

import type { StudioUIMessage } from "@/lib/agent/tools";
import { ReasoningLine } from "./reasoning-line";
import { ToolChip } from "./tool-chip";

export function ChatMessage({ message }: { message: StudioUIMessage }) {
  if (message.role === "user") {
    const text = message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
    return (
      <div className="flex justify-end" data-testid="user-message">
        <p className="max-w-[85%] rounded-2xl rounded-br-md bg-background px-3.5 py-2 text-sm leading-6 whitespace-pre-wrap shadow-[0_1px_2px_rgb(0_0_0/0.05)]">
          {text}
        </p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2" data-testid="assistant-message">
      {message.parts.map((part, index) => {
        switch (part.type) {
          case "text":
            return part.text.trim() === "" ? null : (
              <p key={index} className="text-sm leading-6 whitespace-pre-wrap">
                {part.text}
              </p>
            );
          case "reasoning":
            return <ReasoningLine key={index} part={part} />;
          case "tool-write_art":
          case "tool-edit_art":
          case "tool-view_assets":
          case "tool-ascii_asset":
          case "tool-read_art":
            return <ToolChip key={part.toolCallId} part={part} />;
          default:
            return null;
        }
      })}
    </div>
  );
}
