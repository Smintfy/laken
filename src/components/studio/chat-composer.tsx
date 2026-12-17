"use client";

import { useMachineReducer } from "glimse/reducer";
import { Fragment, useRef } from "react";
import type { Dispatch, SetStateAction } from "react";

import { ArrowUp, Bot, Brain, ChevronDown, CircleAlert, CornerDownRight, ImagePlus, Layers, Marquee, Stop, X } from "@/components/icons";
import type { PixelIcon } from "@/components/icons";
import { usePreviewRef } from "@/components/board/use-preview-ref";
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
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group";
import { MAX_ATTACHMENTS, VARIATIONS } from "@/lib/agent/config";
import type { Effort, Variations } from "@/lib/agent/config";
import { MODELS, MODEL_IDS, PROVIDERS, effortFor } from "@/lib/agent/models";
import type { ModelCatalog, ModelId } from "@/lib/agent/models";
import type { ReferenceImage } from "@/lib/agent/tools";
import type { NodeId, NodeKind } from "@/lib/board/doc";
import type { Prompt } from "@/lib/board/runs";
import { cn } from "@/lib/utils";
import { attachError, attachImagesMachine } from "./attach-images";
import { ReferenceThumb } from "./reference-thumb";

/**
 * A prompt being written: its text, the reference images attached to it, the other nodes of the
 * board it brings in, the model it goes to, how hard that model thinks about it, and how many nodes
 * it makes. `effort` is the one last picked, which the model may not offer.
 */
export type PromptDraft = { text: string; references: Array<ReferenceImage>; attached: Array<NodeId>; model: ModelId; effort: Effort; variations: Variations };

const EFFORT_LABELS: Record<Effort, string> = { minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };

/** A node the composer shows: its kind, or "component" for art marked as one, its title, and its preview when it is art that has one. */
type ShownNode = { kind: NodeKind | "component"; title: string; png: Uint8Array | null };

/**
 * What a prompt is aimed at: the node it is sent from, or several selected nodes, which hold it
 * until one or none is selected.
 */
type Target = ShownNode | { kind: "selection"; count: number };

/** How the composer shows what a prompt is aimed at, and what letting go of it does. */
const TARGETS: Record<Target["kind"], { Icon: PixelIcon; lead: string | null; placeholder: string; clear: string }> = {
  art: { Icon: CornerDownRight, lead: "From", placeholder: "Describe a change…", clear: "Start a new piece instead" },
  component: { Icon: CornerDownRight, lead: "Component", placeholder: "Describe a new piece from this component…", clear: "Start a new piece instead" },
  style: { Icon: CornerDownRight, lead: "Style", placeholder: "Describe a piece in this style…", clear: "Draw without this style" },
  selection: { Icon: Marquee, lead: null, placeholder: "Select one node to prompt from it, or none for a new piece", clear: "Clear the selection" },
};

/** What a node brought in is to the prompt, as the edge it makes will be named. A component brought in is art like any other. */
const ATTACHED_TAGS: Record<ShownNode["kind"], string> = { art: "uses", component: "uses", style: "style" };

/** A small picture of a node, 24px unless `className` sizes it: its art fitted on the checker, or for a style, a square in the style colour. */
function NodeThumb({ node, className }: { node: ShownNode; className?: string }) {
  const previewRef = usePreviewRef(node.png);
  return (
    <span className={cn("grid size-6 shrink-0 place-items-center overflow-hidden border border-ink", node.kind === "style" ? "bg-card" : "bg-checker", className)}>
      {node.kind === "style" ? (
        <span className="size-2 bg-port-style ring-1 ring-ink" />
      ) : (
        node.png && (
          // The source is an object URL set by the ref; next/image has nothing to optimize.
          // oxlint-disable-next-line nextjs/no-img-element
          <img ref={previewRef} alt="" className="max-h-full max-w-full [image-rendering:pixelated]" />
        )
      )}
    </span>
  );
}

type ChatComposerProps = {
  draft: PromptDraft;
  onDraftChange: Dispatch<SetStateAction<PromptDraft>>;
  /** Null starts a new piece. */
  target: Target | null;
  /** The nodes of `draft.attached` the prompt brings in; the prompt is sent with these. */
  attached: ReadonlyArray<ShownNode & { id: NodeId }>;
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
  /** The reasoning levels the model offers and the one in use; null for a model with none. They are picked inside the model menu. */
  const reasoning = choice !== null && effort !== undefined ? { efforts: choice.efforts, effort } : null;
  const [attaching, dispatchAttach] = useMachineReducer(attachImagesMachine, { status: "idle" }, {
    input: { add: (prepared) => onDraftChange((d) => ({ ...d, references: [...d.references, ...prepared].slice(0, MAX_ATTACHMENTS) })) },
  });
  const error = attachError(attaching);
  const fileInput = useRef<HTMLInputElement>(null);
  const ready = (text.trim() !== "" || references.length > 0) && !busy && target?.kind !== "selection";
  const aim = target && { ...TARGETS[target.kind], title: target.kind === "selection" ? `${target.count} nodes selected` : target.title, node: target.kind === "selection" ? null : target };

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
            <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={() => dispatchAttach({ type: "dismiss" })}>
              <X />
            </Button>
          </AlertAction>
        </Alert>
      )}
      <form
        className="flex flex-col bg-popover p-px text-popover-foreground shadow-island"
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
        {/* The title bar names what the prompt starts from. */}
        <div className="flex h-control-sm shrink-0 items-center gap-2 border-b border-ink bg-winbar px-2 whitespace-nowrap text-winbar-foreground">
          {aim ? (
            <>
              <aim.Icon className="shrink-0" />
              {aim.lead !== null && <span>{aim.lead}</span>}
              {aim.node && <NodeThumb node={aim.node} className="size-4" />}
              <span className="min-w-0 truncate" title={aim.title} data-testid="composer-target">
                {aim.title}
              </span>
              {onClearTarget && (
                <Hint
                  label={aim.clear}
                  render={
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={aim.clear}
                      data-testid="clear-target"
                      className="-mr-2 ml-auto text-winbar-foreground"
                      onClick={onClearTarget}
                    />
                  }
                >
                  <X />
                </Hint>
              )}
            </>
          ) : (
            <span>New art</span>
          )}
        </div>
        <div className="flex flex-col gap-2 p-2">
          {/* The well draws the frame, and the caret shows focus: the group's own ring stays off. */}
          <InputGroup className="has-[[data-slot=input-group-control]:focus-visible]:[&:not(:has([popover]_[data-slot=input-group-control]:focus-visible))]:ring-0">
            {attached.length > 0 && (
              <InputGroupAddon align="block-start" className="flex-wrap gap-2 px-2 pt-2 pb-0" data-testid="composer-attached">
                {attached.map((node) => (
                  <span
                    key={node.id}
                    className="inline-flex h-control max-w-56 min-w-0 items-center gap-2 bevel bg-secondary pr-1 pl-1 text-foreground"
                    data-testid="attached-chip"
                    data-title={node.title}
                  >
                    <NodeThumb node={node} />
                    <span className="truncate" title={node.title}>
                      {node.title}
                    </span>
                    <span className="text-muted-foreground">{ATTACHED_TAGS[node.kind]}</span>
                    <InputGroupButton
                      size="icon-sm"
                      aria-label={`Leave ${node.title} out of this prompt`}
                      data-testid="remove-attached"
                      className="text-faint"
                      onClick={() => onDraftChange((d) => ({ ...d, attached: d.attached.filter((id) => id !== node.id) }))}
                    >
                      <X />
                    </InputGroupButton>
                  </span>
                ))}
              </InputGroupAddon>
            )}
            {references.length > 0 && (
              <InputGroupAddon align="block-start" className="flex-wrap px-2" data-testid="composer-references">
                {references.map((reference, index) => (
                  // The same file may be attached twice, so its place is what tells it apart.
                  <div key={index} className="relative">
                    <ReferenceThumb reference={reference} className="h-14 w-auto max-w-32" />
                    <InputGroupButton
                      size="icon-sm"
                      variant="secondary"
                      aria-label={`Remove ${reference.source}`}
                      className="absolute -top-2 -right-2"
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
              className="max-h-48 min-h-14 px-2 pt-2 pb-2 leading-[1.45]"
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
          </InputGroup>
          <div className="flex items-center gap-1">
            <Hint
              label={`Attach reference images (up to ${MAX_ATTACHMENTS})`}
              render={
                // Not disabled when full: a click then says why it attached nothing.
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Attach reference images"
                  data-testid="attach"
                  className="text-muted-foreground"
                  onClick={() => (references.length < MAX_ATTACHMENTS ? fileInput.current?.click() : dispatchAttach({ type: "full" }))}
                />
              }
            >
              <ImagePlus />
            </Hint>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button variant="outline" className="ml-auto" aria-label={reasoning === null ? `Model: ${MODELS[model].label}` : `Model: ${MODELS[model].label}, reasoning: ${EFFORT_LABELS[reasoning.effort]}`} data-testid="model" />}
              >
                <Bot />
                {MODELS[model].label}
                {reasoning !== null && <span className="text-muted-foreground">{EFFORT_LABELS[reasoning.effort]}</span>}
                <ChevronDown />
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="end" className="w-60">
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
                {reasoning !== null && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger aria-label={`Reasoning: ${EFFORT_LABELS[reasoning.effort]}`} data-testid="effort">
                        <Brain />
                        Reasoning
                        <span className="flex-1 text-right text-muted-foreground">{EFFORT_LABELS[reasoning.effort]}</span>
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent className="w-40">
                        <DropdownMenuRadioGroup
                          value={reasoning.effort}
                          onValueChange={(value) => {
                            const level = reasoning.efforts.find((e) => e === value);
                            if (level) { onDraftChange((d) => ({ ...d, effort: level })); }
                          }}
                        >
                          {reasoning.efforts.map((level) => (
                            <DropdownMenuRadioItem key={level} value={level} closeOnClick data-testid={`effort-${level}`}>
                              {EFFORT_LABELS[level]}
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button variant="outline" aria-label={`Variations: ${variations}`} data-testid="variations" />}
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
              <Button variant="default" size="icon" aria-label="Stop" data-testid="stop" onClick={onStop}>
                <Stop />
              </Button>
            ) : (
              <Button type="submit" variant="default" size="icon" aria-label="Send" data-testid="send">
                <ArrowUp />
              </Button>
            )}
          </div>
        </div>
      </form>
    </>
  );
}
