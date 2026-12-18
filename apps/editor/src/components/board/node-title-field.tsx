"use client";

import { getBoard } from "./use-board";

type NodeTitleFieldProps = {
  value: string;
  fallback: string;
  maxLength: number;
  label: string;
  testId: string;
  onTitle: (title: string) => void;
};

export function NodeTitleField({ value, fallback, maxLength, label, testId, onTitle }: NodeTitleFieldProps) {
  const { store } = getBoard();
  return (
    <input
      value={value}
      aria-label={label}
      data-testid={testId}
      placeholder={fallback}
      maxLength={maxLength}
      spellCheck={false}
      autoComplete="off"
      className="nodrag -mx-1 h-4 min-w-0 flex-1 truncate bg-transparent px-1 outline-none placeholder:text-muted-foreground hover:bg-well hover:text-foreground focus:bg-well focus:text-foreground"
      onChange={(event) => onTitle(event.target.value)}
      onBlur={() => {
        if (value.trim() === "") { onTitle(fallback); }
        store.seal();
      }}
    />
  );
}
