"use client";

import { CircleAlert, LoaderCircle } from "lucide-react";

import type { AssetInfo, BuildState } from "@/lib/pxl/runtime/protocol";

type StageStatusProps = {
  build: BuildState | null;
  info: AssetInfo | null;
  building: boolean;
};

function ErrorCard({ title, message }: { title: string; message: string }) {
  return (
    <div
      role="alert"
      data-testid="stage-error"
      className="pointer-events-auto flex w-full max-w-[min(640px,100%)] gap-2.5 rounded-xl border border-destructive/20 bg-background/95 p-3 shadow-[0_1px_2px_rgb(0_0_0/0.04),0_8px_24px_-8px_rgb(0_0_0/0.16)] backdrop-blur"
    >
      <CircleAlert className="mt-px size-4 shrink-0 text-destructive" />
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-[13px] font-medium">{title}</span>
        <pre className="max-h-40 overflow-auto font-mono text-xs leading-5 whitespace-pre-wrap text-destructive">{message}</pre>
      </div>
    </div>
  );
}

export function StageStatus({ build, info, building }: StageStatusProps) {
  const failed = build?.status === "failed" ? build.error : null;
  const assetError = !failed && info && !info.result.ok ? info.result.error : null;

  return (
    <>
      {(failed || assetError) && (
        <div className="pointer-events-none absolute inset-x-4 top-4 flex justify-center">
          {failed ? (
            <ErrorCard title="art.px.js did not load. The canvas shows the last good build." message={failed.message} />
          ) : (
            assetError && <ErrorCard title={`${info?.name} failed to build`} message={assetError.message} />
          )}
        </div>
      )}
      {building && <div data-testid="building" className="pointer-events-none absolute inset-x-0 top-0 h-0.5 animate-pulse bg-brand/70" />}
      {build === null && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" />
            Starting the engine
          </span>
        </div>
      )}
    </>
  );
}
