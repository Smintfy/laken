"use client";

import { Component, ListTree, Palette, Shapes } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { Message, MessageContent } from "@/components/ui/message";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace";
import type { StudioUIMessage } from "@/lib/agent/tools";
import { ReasoningLine } from "./reasoning-line";
import { ReferenceThumb } from "./reference-thumb";
import { RefusedCallChip, ToolChip } from "./tool-chip";
import { blocks, foldSteps, refusedCall } from "./turn-parts";
import type { Part } from "./turn-parts";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function TracePart({ part }: { part: Part }) {
  switch (part.type) {
    case "reasoning":
      return <ReasoningLine part={part} />;
    case "tool-write_art":
    case "tool-edit_art":
    case "tool-view_assets":
    case "tool-ascii_asset":
    case "tool-read_art":
    case "tool-fetch_image":
    case "tool-trace_reference":
    case "tool-web_search":
      return <ToolChip part={part} />;
    default: {
      const call = refusedCall(part);
      return call === undefined ? null : <RefusedCallChip call={call} />;
    }
  }
}

function Steps({ parts }: { parts: ReadonlyArray<Part> }) {
  return (
    <div className="flex flex-col gap-2">
      {blocks(parts).map((block) =>
        block.kind === "text" ? (
          <p key={block.key} className="whitespace-pre-wrap">
            {block.text}
          </p>
        ) : (
          <Trace key={block.key}>
            {block.parts.map((part, index) => (
              <TracePart key={"toolCallId" in part ? part.toolCallId : index} part={part} />
            ))}
          </Trace>
        ),
      )}
    </div>
  );
}

/** `working`: Claude is still on this message, so its steps line says so. */
export function ChatMessage({ message, working }: { message: StudioUIMessage; working: boolean }) {
  if (message.role === "user") {
    const text = message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
    const references = message.parts.flatMap((part) => (part.type === "data-reference" ? [part.data] : []));
    const [style] = message.parts.flatMap((part) => (part.type === "data-style" ? [part.data] : []));
    // The art itself is for Claude; the user sees which nodes it came from.
    const component = message.parts.find((part) => part.type === "data-component")?.data.title;
    const arts = message.parts.flatMap((part) => (part.type === "data-art" ? [part.data.title] : []));
    return (
      <Message align="end" data-testid="user-message">
        <MessageContent>
          {(style || component !== undefined || arts.length > 0) && (
            <div className="flex flex-wrap justify-end gap-1">
              {style && (
                <Badge variant="secondary" title={style.text} className="max-w-full" data-testid="user-style">
                  <Palette data-icon="inline-start" />
                  <span className="truncate">{style.title}</span>
                </Badge>
              )}
              {component !== undefined && (
                <Badge variant="secondary" title={component} className="max-w-full" data-testid="user-component">
                  <Component data-icon="inline-start" />
                  <span className="truncate">{component}</span>
                </Badge>
              )}
              {arts.map((title, index) => (
                <Badge key={index} variant="secondary" title={title} className="max-w-full" data-testid="user-art">
                  <Shapes data-icon="inline-start" />
                  <span className="truncate">{title}</span>
                </Badge>
              ))}
            </div>
          )}
          {references.length > 0 && (
            <div className="flex flex-wrap justify-end gap-2" data-testid="user-references">
              {references.map((reference, index) => (
                <ReferenceThumb key={index} reference={reference} className="h-14 w-auto max-w-full" />
              ))}
            </div>
          )}
          {text !== "" && (
            <Bubble align="end" variant="muted" className="*:data-[slot=bubble-content]:well *:data-[slot=bubble-content]:bg-well">
              <BubbleContent className="whitespace-pre-wrap">{text}</BubbleContent>
            </Bubble>
          )}
        </MessageContent>
      </Message>
    );
  }

  const { steps, stepCount, reply } = foldSteps(message.parts);
  const count = plural(stepCount, "step");
  // With nothing folded away, text among the steps would otherwise go unshown.
  const answer = stepCount > 0 ? reply : message.parts;

  return (
    <Message data-testid="assistant-message">
      <MessageContent>
        {stepCount > 0 && (
          <TraceCollapsible data-testid="steps">
            <TraceCollapsibleTrigger>
              <TraceLine status={working ? "running" : undefined}>
                <TraceIcon>
                  <ListTree />
                </TraceIcon>
                <TraceTitle>{working ? "Working" : count}</TraceTitle>
                {working && <TraceDescription>{count}</TraceDescription>}
              </TraceLine>
            </TraceCollapsibleTrigger>
            <TraceCollapsibleContent>
              <Steps parts={steps} />
            </TraceCollapsibleContent>
          </TraceCollapsible>
        )}
        {blocks(answer).map((block) =>
          block.kind === "text" ? (
            <p key={block.key} className="whitespace-pre-wrap">
              {block.text}
            </p>
          ) : null,
        )}
      </MessageContent>
    </Message>
  );
}
