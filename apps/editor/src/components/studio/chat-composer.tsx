"use client";

import { useMachineReducer } from "glimse/reducer";
import { Fragment, useRef } from "react";
import type { Dispatch, SetStateAction } from "react";

import { ArrowUp, Bot, ChevronDown, CircleAlert, CornerDownRight, ImagePlus, Layers, Marquee, Stop, X } from "@laken/ui/components/icons";
import type { PixelIcon } from "@laken/ui/components/icons";
import { usePreviewRef } from "@/components/board/use-preview-ref";
import { Hint } from "@/components/editor/hint";
import { Alert, AlertAction, AlertDescription } from "@laken/ui/components/ui/alert";
import { Button } from "@laken/ui/components/ui/button";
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
} from "@laken/ui/components/ui/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@laken/ui/components/ui/input-group";
import { MAX_ATTACHMENTS, VARIATIONS } from "@/lib/agent/config";
import type { Effort, Variations } from "@/lib/agent/config";
import { MODELS, MODEL_IDS, PROVIDERS, effortFor } from "@/lib/agent/models";
import type { ModelCatalog, ModelId } from "@/lib/agent/models";
import type { ReferenceImage } from "@/lib/agent/tools";
import { SOUND_REFERENCES } from "@/lib/board/attach";
import type { NodeId, NodeKind } from "@/lib/board/doc";
import type { Prompt } from "@/lib/board/runs";
import { cn } from "@laken/ui/lib/utils";
import { attachError, attachImagesMachine } from "./attach-images";
import { ReferenceThumb } from "./reference-thumb";

type DraftReference = { id: string; image: ReferenceImage };

/** `refused` says why the user's last attempt to add something to the prompt was refused, until they dismiss it or move on. */
export type PromptDraft = { text: string; references: Array<DraftReference>; attached: Array<NodeId>; model: ModelId; effort: Effort; variations: Variations; refused: string | null };

const EFFORT_LABELS: Record<Effort, string> = { minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };

type ShownNode = { kind: NodeKind | "component"; title: string; png: Uint8Array | null; colors: ReadonlyArray<string> };

type Target = ShownNode | { kind: "selection"; count: number };

const TARGETS: Record<Target["kind"], { Icon: PixelIcon; lead: string | null; placeholder: string; clear: string }> = {
  art: { Icon: CornerDownRight, lead: "From", placeholder: "Describe a change…", clear: "Start a new piece instead" },
  component: { Icon: CornerDownRight, lead: "Component", placeholder: "Describe a new piece from this component…", clear: "Start a new piece instead" },
  style: { Icon: CornerDownRight, lead: "Style", placeholder: "Describe a piece in this style…", clear: "Draw without this style" },
  palette: { Icon: CornerDownRight, lead: "Palette", placeholder: "Describe a piece in this palette…", clear: "Draw without this palette" },
  sound: { Icon: CornerDownRight, lead: "Sound", placeholder: "Describe the sound, or a change to it…", clear: "Start a new piece instead" },
  selection: { Icon: Marquee, lead: null, placeholder: "Select one node to prompt from it, or none for a new piece", clear: "Clear the selection" },
};

const NO_FOCUS_GLOW = "has-[[data-slot=input-group-control]:focus-visible]:[&:not(:has([popover]_[data-slot=input-group-control]:focus-visible))]:ring-0";

const ATTACHED_TAGS: Record<ShownNode["kind"], string> = { art: "uses", component: "uses", style: "style", palette: "palette", sound: "sound" };

function NodeThumb({ node, className }: { node: ShownNode; className?: string }) {
  const previewRef = usePreviewRef(node.png);
  const flat = node.kind === "style" || node.kind === "palette" || node.kind === "sound";
  return (
    <span className={cn("grid size-6 shrink-0 place-items-center overflow-hidden border border-ink", flat ? "bg-card" : "bg-checker", className)}>
      {node.kind === "palette" && node.colors.length > 0 ? (
        <span className="grid size-full grid-cols-2 grid-rows-2" data-testid="palette-thumb">
          {Array.from({ length: 4 }, (_, i) => <span key={i} style={{ backgroundColor: node.colors[i] }} />)}
        </span>
      ) : flat ? (
        <span className={cn("size-2 ring-1 ring-ink", node.kind === "style" ? "bg-port-style" : node.kind === "sound" ? "bg-port-sound" : "bg-port-palette")} />
      ) : (
        node.png && (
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
  target: Target | null;
  attached: ReadonlyArray<ShownNode & { id: NodeId }>;
  onClearTarget?: () => void;
  models: ModelCatalog;
  busy: boolean;
  onSend: (prompt: Prompt) => void;
  onStop: () => void;
};

export function ChatComposer({ draft, onDraftChange, target, attached, onClearTarget, models, busy, onSend, onStop }: ChatComposerProps) {
  const { text, references, model, variations } = draft;
  const choice = models[model];
  const effort = effortFor(choice, draft.effort);
  const reasoning = choice !== null && effort !== undefined ? { efforts: choice.efforts, effort } : null;
  const [attaching, dispatchAttach] = useMachineReducer(attachImagesMachine, { status: "idle" }, {
    input: { add: (prepared) => onDraftChange((d) => ({ ...d, references: [...d.references, ...prepared.map((image) => ({ id: crypto.randomUUID(), image }))].slice(0, MAX_ATTACHMENTS) })) },
  });
  const forSound = target?.kind === "sound";
  const unsendable = forSound && references.length > 0 ? `${SOUND_REFERENCES} Remove them to send.` : null;
  const error = attachError(attaching) ?? draft.refused ?? unsendable;
  const fileInput = useRef<HTMLInputElement>(null);
  const ready = (text.trim() !== "" || references.length > 0) && !busy && target?.kind !== "selection" && unsendable === null;
  const refuse = (refused: string) => onDraftChange((d) => ({ ...d, refused }));
  const aim = target && { ...TARGETS[target.kind], title: target.kind === "selection" ? `${target.count} nodes selected` : target.title, node: target.kind === "selection" ? null : target };

  function submit() {
    if (!ready) { return; }
    onSend({ text: text.trim(), references: references.map((reference) => reference.image), attached: attached.map((node) => node.id), model, effort, variations });
    onDraftChange((d) => ({ ...d, text: "", references: [], attached: [], refused: null }));
    dispatchAttach({ type: "dismiss" });
  }

  function attach(files: Iterable<File>) {
    if (forSound) { refuse(SOUND_REFERENCES); return; }
    dispatchAttach({ type: "attach", files: [...files], room: MAX_ATTACHMENTS - references.length });
  }

  function dismiss() {
    dispatchAttach({ type: "dismiss" });
    onDraftChange((d) => ({ ...d, refused: null }));
  }

  return (
    <>
      {error !== null && (
        <Alert variant="destructive" data-testid="attach-error">
          <CircleAlert />
          <AlertDescription className="[overflow-wrap:anywhere]">{error}</AlertDescription>
          <AlertAction>
            <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={dismiss}>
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
        {aim && (
          <div className="flex h-control-sm shrink-0 items-center gap-2 border-b border-ink bg-winbar px-2 whitespace-nowrap text-winbar-foreground">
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
          </div>
        )}
        <div className="flex flex-col gap-2 p-2">
          <InputGroup className={NO_FOCUS_GLOW}>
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
                {references.map(({ id, image }) => (
                  <div key={id} className="relative">
                    <ReferenceThumb reference={image} className="h-14 w-auto max-w-32" />
                    <InputGroupButton
                      size="icon-sm"
                      variant="secondary"
                      aria-label={`Remove ${image.source}`}
                      className="absolute -top-2 -right-2"
                      onClick={() => onDraftChange((d) => ({ ...d, references: d.references.filter((reference) => reference.id !== id) }))}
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
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Attach reference images"
                  data-testid="attach"
                  className="text-muted-foreground"
                  onClick={() => (forSound ? refuse(SOUND_REFERENCES) : references.length < MAX_ATTACHMENTS ? fileInput.current?.click() : dispatchAttach({ type: "full" }))}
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
