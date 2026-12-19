"use client";

import { useEffect, useRef, useState } from "react";
import type { ComponentProps } from "react";

import { Check, Copy } from "@laken/ui/components/icons";
import { Button } from "@laken/ui/components/ui/button";

/** A docs code block, with a button that copies its text. */
export function CodeBlock(props: ComponentProps<"pre">) {
  const block = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) { return; }
    const timeout = setTimeout(() => setCopied(false), 1200);
    return () => clearTimeout(timeout);
  }, [copied]);

  const copy = async () => {
    const pre = block.current;
    if (pre === null) { return; }
    try {
      await navigator.clipboard.writeText(pre.textContent.replace(/\n$/, ""));
      setCopied(true);
    } catch {
      // The browser refused the clipboard: select the code so the visitor can copy it by hand.
      getSelection()?.selectAllChildren(pre);
    }
  };

  return (
    // The code ends short of the button, so a long line scrolls beside it and never under it.
    <div className="relative my-4 bg-well text-foreground well in-[li]:my-2">
      <pre ref={block} className="mr-9 ml-1 overflow-x-auto py-2 pl-2 leading-5 [&>code]:bg-transparent [&>code]:p-0" {...props} />
      <Button variant="ghost" size="icon-sm" className="absolute top-1.5 right-1.5 text-muted-foreground" aria-label={copied ? "Copied" : "Copy"} onClick={() => void copy()}>
        {copied ? <Check /> : <Copy />}
      </Button>
    </div>
  );
}
