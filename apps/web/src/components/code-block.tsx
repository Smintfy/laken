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
    <div className="relative my-4 in-[li]:my-2">
      <pre ref={block} className="overflow-x-auto bg-well py-2 pr-10 pl-3 leading-5 text-foreground well [&>code]:bg-transparent [&>code]:p-0" {...props} />
      <Button variant="ghost" size="icon-sm" className="absolute top-1.5 right-1.5 text-muted-foreground" aria-label={copied ? "Copied" : "Copy"} onClick={() => void copy()}>
        {copied ? <Check /> : <Copy />}
      </Button>
    </div>
  );
}
