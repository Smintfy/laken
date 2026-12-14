"use client";

import { ArrowUp, CircleAlert, CornerDownRight, ImagePlus, Square, X } from "lucide-react";
import { useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import { Hint } from "@/components/editor/hint";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupText, InputGroupTextarea } from "@/components/ui/input-group";
import { MAX_ATTACHMENTS } from "@/lib/agent/config";
import { prepareReference } from "@/lib/agent/reference";
import type { ReferenceImage } from "@/lib/agent/tools";
import { ReferenceThumb } from "./reference-thumb";

/** A prompt being written: its text and the reference images attached to it. */
export type PromptDraft = { text: string; references: Array<ReferenceImage> };

type ChatComposerProps = {
  draft: PromptDraft;
  onDraftChange: Dispatch<SetStateAction<PromptDraft>>;
  /** Title of the node a prompt builds on; null starts a new piece. */
  target: string | null;
  /** Given when the target can be let go of, so the next prompt starts a new piece. */
  onClearTarget?: () => void;
  busy: boolean;
  onSend: (text: string, references: Array<ReferenceImage>) => void;
  onStop: () => void;
};

export function ChatComposer({ draft, onDraftChange, target, onClearTarget, busy, onSend, onStop }: ChatComposerProps) {
  const { text, references } = draft;
  const [attachError, setAttachError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const ready = (text.trim() !== "" || references.length > 0) && !busy;

  function submit() {
    if (!ready) { return; }
    onSend(text.trim(), references);
    onDraftChange({ text: "", references: [] });
    setAttachError(null);
  }

  const full = `A prompt can carry up to ${MAX_ATTACHMENTS} images.`;

  function attach(files: Iterable<File>) {
    const all = [...files];
    const taken = all.slice(0, Math.max(0, MAX_ATTACHMENTS - references.length));
    setAttachError(taken.length < all.length ? full : null);
    void Promise.allSettled(taken.map((file) => prepareReference(file, file.name))).then((results) => {
      const failed = results.find((result) => result.status === "rejected");
      if (failed) { setAttachError(failed.reason instanceof Error ? failed.reason.message : String(failed.reason)); }
      const prepared = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
      onDraftChange((d) => ({ ...d, references: [...d.references, ...prepared].slice(0, MAX_ATTACHMENTS) }));
    });
  }

  return (
    <>
      {attachError !== null && (
        <Alert variant="destructive" data-testid="attach-error">
          <CircleAlert />
          <AlertDescription className="[overflow-wrap:anywhere]">{attachError}</AlertDescription>
          <AlertAction>
            <Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={() => setAttachError(null)}>
              <X />
            </Button>
          </AlertAction>
        </Alert>
      )}
      {/* Opaque, because the composer floats over the board. */}
      <form
        className="rounded-lg bg-background"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); }
        }}
        onDrop={(event) => {
          if (event.dataTransfer.files.length === 0) { return; }
          event.preventDefault();
          attach(event.dataTransfer.files);
        }}
      >
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          multiple
          hidden
          data-testid="attach-input"
          onChange={(event) => {
            attach(event.target.files ?? []);
            event.target.value = "";
          }}
        />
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
          {references.length > 0 && (
            <InputGroupAddon align="block-start" className="flex-wrap" data-testid="composer-references">
              {references.map((reference, index) => (
                // The same file may be attached twice, so its place is what tells it apart.
                <div key={index} className="relative">
                  <ReferenceThumb reference={reference} className="h-14 w-auto max-w-32" />
                  <InputGroupButton
                    size="icon-xs"
                    variant="secondary"
                    aria-label={`Remove ${reference.source}`}
                    className="absolute -top-1.5 -right-1.5"
                    onClick={() => onDraftChange((d) => ({ ...d, references: d.references.filter((_, i) => i !== index) }))}
                  >
                    <X />
                  </InputGroupButton>
                </div>
              ))}
            </InputGroupAddon>
          )}
          <InputGroupTextarea
            value={text}
            aria-label="Message Claude"
            data-testid="composer"
            placeholder={target !== null ? "Describe a change…" : "Describe a sprite, a scene or an animation…"}
            className="max-h-48"
            onChange={(event) => onDraftChange((d) => ({ ...d, text: event.target.value }))}
            onPaste={(event) => {
              const images = [...event.clipboardData.files].filter((file) => file.type.startsWith("image/"));
              if (images.length === 0) { return; }
              event.preventDefault();
              attach(images);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                submit();
              }
            }}
          />
          <InputGroupAddon align="block-end">
            <Hint
              label={`Attach reference images (up to ${MAX_ATTACHMENTS})`}
              render={
                // Not disabled when full: a disabled control fades the whole input group.
                <InputGroupButton
                  size="icon-xs"
                  aria-label="Attach reference images"
                  data-testid="attach"
                  onClick={() => (references.length < MAX_ATTACHMENTS ? fileInput.current?.click() : setAttachError(full))}
                />
              }
            >
              <ImagePlus />
            </Hint>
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
    </>
  );
}
