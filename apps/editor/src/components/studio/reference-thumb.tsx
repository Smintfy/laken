"use client";

import Image from "next/image";

import type { ReferenceImage } from "@/lib/agent/tools";
import { cn } from "@laken/ui/lib/utils";

export function ReferenceThumb({ reference, className }: { reference: ReferenceImage; className?: string }) {
  return (
    <Image
      src={`data:${reference.mediaType};base64,${reference.data}`}
      alt={reference.source}
      title={`${reference.source} · ${reference.w}×${reference.h}`}
      width={Math.round(reference.w * reference.scale)}
      height={Math.round(reference.h * reference.scale)}
      unoptimized
      className={cn("rounded-md border object-contain", reference.scale > 1 && "[image-rendering:pixelated]", className)}
    />
  );
}
