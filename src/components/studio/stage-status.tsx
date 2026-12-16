"use client";

import { CircleAlert } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import type { AssetInfo, BuildState } from "@/lib/engine/runtime/protocol";

type StageStatusProps = {
  build: BuildState | null;
  info: AssetInfo | null;
  building: boolean;
};

function ErrorCard({ title, message }: { title: string; message: string }) {
  return (
    <Alert variant="destructive" data-testid="stage-error" className="pointer-events-auto max-w-[min(640px,100%)]">
      <CircleAlert />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <pre className="max-h-40 overflow-auto font-mono text-xs whitespace-pre-wrap">{message}</pre>
      </AlertDescription>
    </Alert>
  );
}

export function StageStatus({ build, info, building }: StageStatusProps) {
  const failed = build?.status === "failed" ? build.error : null;
  const assetError = !failed && info && !info.result.ok ? info.result.error : null;

  return (
    <>
      {(failed || assetError) && (
        // Under the islands at the top of the stage.
        <div className="pointer-events-none absolute inset-x-4 top-17 flex justify-center">
          {failed ? (
            <ErrorCard title="art.js did not load. The canvas shows the last good build." message={failed.message} />
          ) : (
            assetError && <ErrorCard title={`${info?.name} failed to build`} message={assetError.message} />
          )}
        </div>
      )}
      {building && (
        <div data-testid="building" className="pointer-events-none absolute top-17 right-4">
          <Spinner />
        </div>
      )}
      {build === null && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner />
            Starting the engine
          </span>
        </div>
      )}
    </>
  );
}
