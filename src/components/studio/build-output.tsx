"use client";

import { CircleAlert, CircleCheck, Terminal } from "lucide-react";

import { Spinner } from "@/components/ui/spinner";
import type { BuildState, ErrInfo } from "@/lib/engine/runtime/protocol";

type BuildOutputProps = {
  build: BuildState | null;
  building: boolean;
  onJump: (line: number, column: number) => void;
};

function errorsOf(build: BuildState): Array<ErrInfo> {
  if (build.status === "failed") { return [build.error]; }
  return [
    ...build.assets.flatMap((a) => (a.result.ok ? [] : [a.result.error])),
    ...build.sheets.flatMap((s) => (s.result.ok ? [] : [s.result.error])),
  ];
}

function position(error: ErrInfo): { line: number; column: number } | null {
  const match = /:(\d+):(\d+)/.exec(error.loc ?? error.message);
  return match ? { line: Number(match[1]), column: Number(match[2]) } : null;
}

function summary(build: BuildState | null, building: boolean, errors: number): string {
  if (build === null) { return "Starting the engine…"; }
  if (building) { return "Building…"; }
  if (build.status === "failed") { return `Did not load · ${build.ms} ms`; }
  const count = `${build.assets.length} asset${build.assets.length === 1 ? "" : "s"}`;
  return `Built in ${build.ms} ms · ${count} · ${errors === 0 ? "no errors" : `${errors} error${errors === 1 ? "" : "s"}`}`;
}

export function BuildOutput({ build, building, onJump }: BuildOutputProps) {
  const errors = build ? errorsOf(build) : [];
  const logs = build?.logs ?? [];

  return (
    <div className="flex max-h-[40%] min-h-11 shrink-0 flex-col border-t" data-testid="build-output">
      <div className="flex h-10 shrink-0 items-center gap-2 px-4 text-sm text-muted-foreground">
        {building || build === null ? (
          <Spinner />
        ) : errors.length > 0 ? (
          <CircleAlert className="size-4 text-destructive" />
        ) : (
          <CircleCheck className="size-4" />
        )}
        <span className="tabular-nums">{summary(build, building, errors.length)}</span>
      </div>
      {(errors.length > 0 || logs.length > 0) && (
        <div className="flex min-h-0 flex-col gap-1 overflow-y-auto px-2 pb-3 font-mono text-xs leading-5">
          {errors.map((error, index) => {
            const at = position(error);
            return (
              <button
                key={`e${index}`}
                type="button"
                data-testid="build-error"
                disabled={at === null}
                onClick={() => at && onJump(at.line, at.column)}
                className="rounded-md px-2 py-1 text-left whitespace-pre-wrap text-destructive hover:bg-muted disabled:hover:bg-transparent"
              >
                {error.message}
              </button>
            );
          })}
          {logs.length > 0 && (
            <div className="flex flex-col px-2 pt-1">
              <span className="flex items-center gap-1.5 pb-1 font-sans font-medium text-muted-foreground">
                <Terminal className="size-3.5" />
                Console
              </span>
              {logs.map((line, index) => (
                <span key={`l${index}`} className="whitespace-pre-wrap">
                  {line}
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
