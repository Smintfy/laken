"use client";

import { useRef } from "react";

import type { BuildState } from "@/lib/pxl/runtime/protocol";
import type { StudioStore } from "@/lib/studio/store";
import { BuildOutput } from "./build-output";

type CodeViewProps = {
  store: StudioStore;
  source: string;
  build: BuildState | null;
  building: boolean;
};

const LINE_HEIGHT = 20;
const INDENT = "  ";

function lineNumbers(source: string): string {
  let count = 1;
  for (let i = 0; i < source.length; i++) if (source.charCodeAt(i) === 10) count++;
  return Array.from({ length: count }, (_, i) => i + 1).join("\n");
}

export function CodeView({ store, source, build, building }: CodeViewProps) {
  const textRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  function jump(line: number, column: number) {
    const text = textRef.current;
    if (text === null) return;
    const lines = text.value.split("\n");
    let offset = 0;
    for (let i = 0; i < Math.min(line - 1, lines.length); i++) offset += lines[i].length + 1;
    offset += Math.max(0, column - 1);
    text.focus();
    text.setSelectionRange(offset, offset);
    text.scrollTop = Math.max(0, (line - 1) * LINE_HEIGHT - text.clientHeight / 3);
  }

  return (
    <div className="absolute inset-0 flex flex-col" data-testid="code-view">
      <div className="relative flex min-h-0 flex-1">
        <div
          ref={gutterRef}
          aria-hidden
          className="w-14 shrink-0 overflow-hidden border-r bg-muted/30 py-3 pr-3 text-right font-mono text-[13px] whitespace-pre text-muted-foreground/60 tabular-nums select-none"
          style={{ lineHeight: `${LINE_HEIGHT}px` }}
        >
          {lineNumbers(source)}
          {/* Room for the textarea's horizontal scrollbar, so both scroll the same height. */}
          <div className="h-12" />
        </div>
        <textarea
          ref={textRef}
          value={source}
          wrap="off"
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          aria-label="art.px.js"
          data-testid="code-editor"
          placeholder={"// art.px.js is empty. Write pxl here, open an example, or ask Claude.\nuse(\"sweetie16\")"}
          className="min-w-0 flex-1 resize-none overflow-auto bg-transparent px-4 py-3 font-mono text-[13px] whitespace-pre text-foreground caret-brand outline-none [tab-size:2] placeholder:text-muted-foreground/60"
          style={{ lineHeight: `${LINE_HEIGHT}px` }}
          onChange={(event) => store.edit(event.target.value)}
          onScroll={(event) => {
            if (gutterRef.current) gutterRef.current.scrollTop = event.currentTarget.scrollTop;
          }}
          onKeyDown={(event) => {
            if (event.key !== "Tab" || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
            event.preventDefault();
            const text = event.currentTarget;
            // insertText keeps the browser's own undo history; setRangeText is the fallback.
            if (!document.execCommand("insertText", false, INDENT)) {
              text.setRangeText(INDENT, text.selectionStart, text.selectionEnd, "end");
              store.edit(text.value);
            }
          }}
        />
      </div>
      <BuildOutput build={build} building={building} onJump={jump} />
    </div>
  );
}
