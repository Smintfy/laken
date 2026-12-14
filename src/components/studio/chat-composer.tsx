"use client";

import { ArrowUp, CornerDownRight, Square, X } from "lucide-react";
import { Hint } from "@/components/editor/hint";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupText, InputGroupTextarea } from "@/components/ui/input-group";

type ChatComposerProps = {
  text: string;
  onTextChange: (text: string) => void;
  /** Title of the node a prompt builds on; null starts a new piece. */
  target: string | null;
  /** Given when the target can be let go of, so the next prompt starts a new piece. */
  onClearTarget?: () => void;
  busy: boolean;
  onSend: (text: string) => void;
  onStop: () => void;
};

export function ChatComposer({ text, onTextChange, target, onClearTarget, busy, onSend, onStop }: ChatComposerProps) {
  const ready = text.trim() !== "" && !busy;

  function submit() {
    if (!ready) { return; }
    onSend(text.trim());
    onTextChange("");
  }

  return (
    // Opaque, because the composer floats over the board.
    <form
      className="rounded-lg bg-background"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <InputGroup>
        {target !== null && (
          <InputGroupAddon align="block-start">
            <InputGroupText className="min-w-0" title={target} data-testid="composer-target">
              <CornerDownRight />
              <span className="truncate">{target}</span>
            </InputGroupText>
            {onClearTarget && (
              <Hint
                label="Start a new piece instead"
                render={
                  <InputGroupButton
                    size="icon-xs"
                    aria-label="Start a new piece instead"
                    data-testid="clear-target"
                    className="ml-auto"
                    onClick={onClearTarget}
                  />
                }
              >
                <X />
              </Hint>
            )}
          </InputGroupAddon>
        )}
        <InputGroupTextarea
          value={text}
          aria-label="Message Claude"
          data-testid="composer"
          placeholder={target !== null ? "Describe a change…" : "Describe a sprite, a scene or an animation…"}
          className="max-h-48"
          onChange={(event) => onTextChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
        />
        <InputGroupAddon align="block-end">
          {busy ? (
            <InputGroupButton variant="default" size="icon-xs" aria-label="Stop" data-testid="stop" className="ml-auto" onClick={onStop}>
              <Square />
            </InputGroupButton>
          ) : (
            <InputGroupButton
              type="submit"
              variant="default"
              size="icon-xs"
              aria-label="Send"
              data-testid="send"
              className="ml-auto"
            >
              <ArrowUp />
            </InputGroupButton>
          )}
        </InputGroupAddon>
      </InputGroup>
    </form>
  );
}
