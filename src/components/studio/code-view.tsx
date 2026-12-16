"use client";

import { useRef } from "react";

import type { BuildState } from "@/lib/engine/runtime/protocol";
import type { ArtStudio } from "@/lib/studio/art-studio";
import { BuildOutput } from "./build-output";

type CodeViewProps = {
  studio: ArtStudio;
  source: string;
  build: BuildState | null;
  building: boolean;
  /** How much of the bottom the composer floating there covers: the view ends above it. */
  covered: number;
};

const LINE_HEIGHT = 20;
/** Room over the first line for the islands floating at the top. */
const TOP = 68;
const INDENT = "  ";

function lineNumbers(source: string): string {
  let count = 1;
  for (let i = 0; i < source.length; i++) { if (source.charCodeAt(i) === 10) { count++; } }
  return Array.from({ length: count }, (_, i) => i + 1).join("\n");
}

export function CodeView({ studio, source, build, building, covered }: CodeViewProps) {
  const textRef = useRef<HTMLTextAreaElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  function jump(line: number, column: number) {
    const text = textRef.current;
    if (text === null) { return; }
    const lines = text.value.split("\n");
    let offset = 0;
    for (let i = 0; i < Math.min(line - 1, lines.length); i++) { offset += lines[i].length + 1; }
    offset += Math.max(0, column - 1);
    text.focus();
    text.setSelectionRange(offset, offset);
    text.scrollTop = Math.max(0, TOP + (line - 1) * LINE_HEIGHT - text.clientHeight / 3);
  }

  return (
    <div className="absolute inset-x-0 top-0 flex flex-col bg-background" style={{ bottom: covered }} data-testid="code-view">
      <div className="relative flex min-h-0 flex-1">
        <div
          ref={gutterRef}
          aria-hidden
          className="w-14 shrink-0 overflow-hidden border-r bg-card pr-3 pb-3 text-right font-mono text-sm whitespace-pre text-faint tabular-nums select-none"
          style={{ lineHeight: `${LINE_HEIGHT}px`, paddingTop: TOP }}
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
          aria-label="art.js"
          data-testid="code-editor"
          placeholder={"// art.js is empty. Write code here, or ask Claude.\nuse(\"sweetie16\")"}
          className="min-w-0 flex-1 resize-none overflow-auto bg-transparent px-4 pb-3 font-mono text-sm whitespace-pre outline-none [tab-size:2] placeholder:text-muted-foreground"
          style={{ lineHeight: `${LINE_HEIGHT}px`, paddingTop: TOP }}
          onChange={(event) => studio.edit(event.target.value)}
          onScroll={(event) => {
            if (gutterRef.current) { gutterRef.current.scrollTop = event.currentTarget.scrollTop; }
          }}
          onKeyDown={(event) => {
            if (event.key !== "Tab" || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) { return; }
            event.preventDefault();
            const text = event.currentTarget;
            // insertText keeps the browser's own undo history; setRangeText is the fallback.
            if (!document.execCommand("insertText", false, INDENT)) {
              text.setRangeText(INDENT, text.selectionStart, text.selectionEnd, "end");
              studio.edit(text.value);
            }
          }}
        />
      </div>
      <BuildOutput build={build} building={building} onJump={jump} />
    </div>
  );
}
