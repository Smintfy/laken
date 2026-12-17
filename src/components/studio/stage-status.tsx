"use client";

import { CircleAlert } from "@/components/icons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Spinner } from "@/components/ui/spinner";
import type { AssetInfo, BuildState } from "@/lib/engine/runtime/protocol";

function ErrorCard({ title, message }: { title: string; message: string }) {
  return (
    <Alert variant="destructive" data-testid="stage-error" className="pointer-events-auto max-w-[min(640px,100%)] border-0 shadow-island">
      <CircleAlert />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>
        <pre className="max-h-40 overflow-auto font-mono whitespace-pre-wrap">{message}</pre>
      </AlertDescription>
    </Alert>
  );
}

/** Why the stage shows old art or none: the build or the selected asset failed. */
export function StageError({ build, info }: { build: BuildState | null; info: AssetInfo | null }) {
  if (build?.status === "failed") {
    return <ErrorCard title="art.js did not load. The canvas shows the last good build." message={build.error.message} />;
  }
  if (info && !info.result.ok) {
    return <ErrorCard title={`${info.name} failed to build`} message={info.result.error.message} />;
  }
  return null;
}

export function StageStatus({ build, building }: { build: BuildState | null; building: boolean }) {
  return (
    <>
      {building && (
        <div data-testid="building" className="pointer-events-none absolute top-4 right-4 text-ground-foreground">
          <Spinner />
        </div>
      )}
      {build === null && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="flex items-center gap-2 text-ground-muted">
            <Spinner />
            Starting the engine
          </span>
        </div>
      )}
    </>
  );
}
