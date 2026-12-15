"use client";

import { ArrowUp, Bot, Brain, ChevronDown, CircleAlert, CornerDownRight, ImagePlus, Layers, Palette, Shapes, Square, SquareDashedMousePointer, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useMachineReducer } from "glimse/reducer";
import { Fragment, useRef } from "react";
import type { Dispatch, SetStateAction } from "react";
import { Hint } from "@/components/editor/hint";
import { Alert, AlertAction, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupText, InputGroupTextarea } from "@/components/ui/input-group";
import { MAX_ATTACHMENTS, VARIATIONS } from "@/lib/agent/config";
import type { Effort, Variations } from "@/lib/agent/config";
import { MODELS, MODEL_IDS, PROVIDERS, effortFor } from "@/lib/agent/models";
import type { ModelCatalog, ModelId } from "@/lib/agent/models";
import type { ReferenceImage } from "@/lib/agent/tools";
import type { NodeId, NodeKind } from "@/lib/board/doc";
import type { Prompt } from "@/lib/board/runs";
import { attachError, attachImagesMachine } from "./attach-images";
import { ReferenceThumb } from "./reference-thumb";

/**
 * A prompt being written: its text, the reference images attached to it, the other nodes of the
 * board it brings in, the model it goes to, how hard that model thinks about it, and how many nodes
 * it makes. `effort` is the one last picked, which the model may not offer.
 */
export type PromptDraft = { text: string; references: Array<ReferenceImage>; attached: Array<NodeId>; model: ModelId; effort: Effort; variations: Variations };

const EFFORT_LABELS: Record<Effort, string> = { minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };

/**
 * What a prompt is aimed at: the node it is sent from, or several selected nodes, which hold it
 * until one or none is selected.
 */
type Target = { kind: NodeKind; title: string } | { kind: "selection"; count: number };

/** How the composer shows what a prompt is aimed at, and what letting go of it does. */
const TARGETS: Record<Target["kind"], { Icon: LucideIcon; placeholder: string; clear: string }> = {
  art: { Icon: CornerDownRight, placeholder: "Describe a change…", clear: "Start a new piece instead" },
  style: { Icon: Palette, placeholder: "Describe a piece in this style…", clear: "Draw without this style" },
  selection: { Icon: SquareDashedMousePointer, placeholder: "Select one node to prompt from it, or none for a new piece", clear: "Clear the selection" },
};

const ATTACHED_ICONS: Record<NodeKind, LucideIcon> = { art: Shapes, style: Palette };

type ChatComposerProps = {
  draft: PromptDraft;
  onDraftChange: Dispatch<SetStateAction<PromptDraft>>;
  /** Null starts a new piece. */
  target: Target | null;
  /** The nodes of `draft.attached` the prompt brings in; the prompt is sent with these. */
  attached: ReadonlyArray<{ id: NodeId; title: string; kind: NodeKind }>;
  /** Given when the target can be let go of, so the next prompt starts a new piece. */
  onClearTarget?: () => void;
  /** The efforts each model offers. */
  models: ModelCatalog;
  busy: boolean;
  onSend: (prompt: Prompt) => void;
  onStop: () => void;
};

export function ChatComposer({ draft, onDraftChange, target, attached, onClearTarget, models, busy, onSend, onStop }: ChatComposerProps) {
  const { text, references, model, variations } = draft;
  const choice = models[model];
  const effort = effortFor(choice, draft.effort);
  const [attaching, dispatchAttach] = useMachineReducer(attachImagesMachine, { status: "idle" }, {
    input: { add: (prepared) => onDraftChange((d) => ({ ...d, references: [...d.references, ...prepared].slice(0, MAX_ATTACHMENTS) })) },
  });
  const error = attachError(attaching);
  const fileInput = useRef<HTMLInputElement>(null);
  const ready = (text.trim() !== "" || references.length > 0) && !busy && target?.kind !== "selection";
  const aim = target && { ...TARGETS[target.kind], title: target.kind === "selection" ? `${target.count} nodes selected` : target.title };

  function submit() {
    if (!ready) { return; }
    onSend({ text: text.trim(), references, attached: attached.map((node) => node.id), model, effort, variations });
    onDraftChange((d) => ({ ...d, text: "", references: [], attached: [] }));
    dispatchAttach({ type: "dismiss" });
  }

  function attach(files: Iterable<File>) {
    dispatchAttach({ type: "attach", files: [...files], room: MAX_ATTACHMENTS - references.length });
  }

  return (
    <>
      {error !== null && (
        <Alert variant="destructive" data-testid="attach-error">
          <CircleAlert />
          <AlertDescription className="[overflow-wrap:anywhere]">{error}</AlertDescription>
          <AlertAction>
            <Button variant="ghost" size="icon-xs" aria-label="Dismiss" onClick={() => dispatchAttach({ type: "dismiss" })}>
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
          {aim && (
            <InputGroupAddon align="block-start">
              <InputGroupText className="min-w-0" title={aim.title} data-testid="composer-target">
                <aim.Icon />
                <span className="truncate">{aim.title}</span>
              </InputGroupText>
              {onClearTarget && (
                <Hint
                  label={aim.clear}
                  render={
                    <InputGroupButton
                      size="icon-xs"
                      aria-label={aim.clear}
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
          {attached.length > 0 && (
            <InputGroupAddon align="block-start" className="flex-wrap gap-x-3 gap-y-1" data-testid="composer-attached">
              {attached.map((node) => {
                const Icon = ATTACHED_ICONS[node.kind];
                return (
                  <div key={node.id} className="flex max-w-48 min-w-0 items-center gap-0.5" data-testid="attached-chip" data-title={node.title}>
                    <InputGroupText className="min-w-0" title={node.title}>
                      <Icon />
                      <span className="truncate">{node.title}</span>
                    </InputGroupText>
                    <InputGroupButton
                      size="icon-xs"
                      aria-label={`Leave ${node.title} out of this prompt`}
                      data-testid="remove-attached"
                      onClick={() => onDraftChange((d) => ({ ...d, attached: d.attached.filter((id) => id !== node.id) }))}
                    >
                      <X />
                    </InputGroupButton>
                  </div>
                );
              })}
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
            aria-label="Prompt"
            data-testid="composer"
            placeholder={aim?.placeholder ?? "Describe a sprite, a scene or an animation…"}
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
                  onClick={() => (references.length < MAX_ATTACHMENTS ? fileInput.current?.click() : dispatchAttach({ type: "full" }))}
                />
              }
            >
              <ImagePlus />
            </Hint>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<InputGroupButton size="xs" className="ml-auto" aria-label={`Model: ${MODELS[model].label}`} data-testid="model" />}
              >
                <Bot />
                {MODELS[model].label}
                <ChevronDown />
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="end" className="w-52">
                <DropdownMenuRadioGroup
                  value={model}
                  onValueChange={(value) => {
                    const picked = MODEL_IDS.find((id) => id === value);
                    if (picked) { onDraftChange((d) => ({ ...d, model: picked })); }
                  }}
                >
                  {PROVIDERS.map((provider, index) => (
                    <Fragment key={provider.id}>
                      {index > 0 && <DropdownMenuSeparator />}
                      <DropdownMenuGroup data-testid="model-group" data-provider={provider.id}>
                        <DropdownMenuLabel>{provider.label}</DropdownMenuLabel>
                        {MODEL_IDS.filter((id) => MODELS[id].provider === provider.id).map((id) => (
                          <DropdownMenuRadioItem key={id} value={id} closeOnClick data-testid="model-option" data-model={id}>
                            {MODELS[id].label}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuGroup>
                    </Fragment>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            {choice !== null && effort !== undefined && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={<InputGroupButton size="xs" aria-label={`Reasoning: ${EFFORT_LABELS[effort]}`} data-testid="effort" />}
                >
                  <Brain />
                  {EFFORT_LABELS[effort]}
                  <ChevronDown />
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="end">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>Reasoning</DropdownMenuLabel>
                    <DropdownMenuRadioGroup
                      value={effort}
                      onValueChange={(value) => {
                        const level = choice.efforts.find((e) => e === value);
                        if (level) { onDraftChange((d) => ({ ...d, effort: level })); }
                      }}
                    >
                      {choice.efforts.map((level) => (
                        <DropdownMenuRadioItem key={level} value={level} closeOnClick data-testid={`effort-${level}`}>
                          {EFFORT_LABELS[level]}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<InputGroupButton size="xs" aria-label={`Variations: ${variations}`} data-testid="variations" />}
              >
                <Layers />
                {variations}
                <ChevronDown />
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="end">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Variations</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={variations}
                    onValueChange={(value) => {
                      const count = VARIATIONS.find((n) => n === value);
                      if (count) { onDraftChange((d) => ({ ...d, variations: count })); }
                    }}
                  >
                    {VARIATIONS.map((count) => (
                      <DropdownMenuRadioItem key={count} value={count} closeOnClick data-testid={`variations-${count}`}>
                        {count}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            {busy ? (
              <InputGroupButton variant="default" size="icon-xs" aria-label="Stop" data-testid="stop" onClick={onStop}>
                <Square />
              </InputGroupButton>
            ) : (
              <InputGroupButton
                type="submit"
                variant="default"
                size="icon-xs"
                aria-label="Send"
                data-testid="send"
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
