"use client";

import { Component, ListTree, Palette, RotateCw, Shapes, Speaker, Swatches } from "@laken/ui/components/icons";
import { Badge } from "@laken/ui/components/ui/badge";
import { Bubble, BubbleContent } from "@laken/ui/components/ui/bubble";
import { Message, MessageContent } from "@laken/ui/components/ui/message";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@laken/ui/components/ui/trace";
import type { RetryNote, StudioUIMessage } from "@/lib/agent/tools";
import { ReasoningLine } from "./reasoning-line";
import { ReferenceThumb } from "./reference-thumb";
import { RefusedCallChip, ToolChip } from "./tool-chip";
import { blocks, foldSteps, isToolPart, refusedCall } from "./turn-parts";
import type { Part } from "./turn-parts";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const RETRIED: Record<RetryNote["after"], string> = { failed: "Retried after an error", stopped: "Retried after a stop", interrupted: "Retried after Laken stopped" };

function TracePart({ part }: { part: Part }) {
  if (part.type === "reasoning") { return <ReasoningLine part={part} />; }
  if (isToolPart(part)) { return <ToolChip part={part} />; }
  const call = refusedCall(part);
  return call === undefined ? null : <RefusedCallChip call={call} />;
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

export function ChatMessage({ message, working }: { message: StudioUIMessage; working: boolean }) {
  if (message.role === "user") {
    const text = message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
    const references = message.parts.flatMap((part) => (part.type === "data-reference" ? [part.data] : []));
    const [style] = message.parts.flatMap((part) => (part.type === "data-style" ? [part.data] : []));
    const [palette] = message.parts.flatMap((part) => (part.type === "data-palette" ? [part.data] : []));
    const component = message.parts.find((part) => part.type === "data-component")?.data.title;
    const sound = message.parts.find((part) => part.type === "data-sound")?.data.title;
    const arts = message.parts.flatMap((part) => (part.type === "data-art" ? [part.data.title] : []));
    const retry = message.parts.find((part) => part.type === "data-retry")?.data;
    return (
      <Message align="end" data-testid="user-message">
        <MessageContent>
          {retry && (
            <div className="flex justify-end">
              <Badge variant="secondary" title={retry.after === "failed" ? retry.error : undefined} className="max-w-full" data-testid="user-retry">
                <RotateCw data-icon="inline-start" />
                <span className="truncate">{RETRIED[retry.after]}</span>
              </Badge>
            </div>
          )}
          {(style || palette || component !== undefined || sound !== undefined || arts.length > 0) && (
            <div className="flex flex-wrap justify-end gap-1">
              {style && (
                <Badge variant="secondary" title={style.text} className="max-w-full" data-testid="user-style">
                  <Palette data-icon="inline-start" />
                  <span className="truncate">{style.title}</span>
                </Badge>
              )}
              {palette && (
                <Badge variant="secondary" title={palette.colors.length === 1 ? "1 color" : `${palette.colors.length} colors`} className="max-w-full" data-testid="user-palette">
                  <Swatches data-icon="inline-start" />
                  <span className="truncate">{palette.title}</span>
                </Badge>
              )}
              {component !== undefined && (
                <Badge variant="secondary" title={component} className="max-w-full" data-testid="user-component">
                  <Component data-icon="inline-start" />
                  <span className="truncate">{component}</span>
                </Badge>
              )}
              {sound !== undefined && (
                <Badge variant="secondary" title={sound} className="max-w-full" data-testid="user-sound">
                  <Speaker data-icon="inline-start" />
                  <span className="truncate">{sound}</span>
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
            <Bubble align="end">
              <BubbleContent className="whitespace-pre-wrap">{text}</BubbleContent>
            </Bubble>
          )}
        </MessageContent>
      </Message>
    );
  }

  const { steps, stepCount, reply } = foldSteps(message.parts);
  const count = plural(stepCount, "step");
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
