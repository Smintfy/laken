"use client";

import { ArrowUpRight } from "lucide-react";

const SUGGESTIONS = [
  "A 16×16 slime with a two-frame bounce",
  "A sword icon with a glint on the blade",
  "A cozy campfire scene at night, flickering",
  "Make the selected asset read better at 1×",
];

export function ChatEmpty({ onPick, disabled }: { onPick: (prompt: string) => void; disabled: boolean }) {
  return (
    <div className="flex flex-1 flex-col justify-end gap-5 px-4 pb-4" data-testid="chat-empty">
      <div className="flex flex-col gap-1.5">
        <h2 className="text-[15px] font-semibold">What should we draw?</h2>
        <p className="text-sm leading-6 text-pretty text-muted-foreground">
          Describe a sprite, a scene or an animation. Claude writes it in pxl, and the canvas replays every stroke.
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        {SUGGESTIONS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={disabled}
            data-testid="suggestion"
            onClick={() => onPick(prompt)}
            className="group flex items-center justify-between gap-3 rounded-lg border bg-background/60 px-3 py-2 text-left text-[13px] transition-colors hover:bg-background disabled:opacity-50"
          >
            {prompt}
            <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:-translate-y-px group-hover:translate-x-px group-hover:text-foreground" />
          </button>
        ))}
      </div>
    </div>
  );
}
