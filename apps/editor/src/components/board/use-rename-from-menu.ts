"use client";

import { useRef } from "react";

export function useRenameFromMenu() {
  const field = useRef<HTMLInputElement>(null);
  const asked = useRef(false);
  return {
    field,
    askToRename: () => { asked.current = true; },
    menu: {
      onOpenChange: (open: boolean) => {
        if (open) { asked.current = false; }
      },
      onOpenChangeComplete: (open: boolean) => {
        if (open || !asked.current) { return; }
        field.current?.focus();
        field.current?.select();
      },
    },
    finalFocus: () => !asked.current,
  };
}
