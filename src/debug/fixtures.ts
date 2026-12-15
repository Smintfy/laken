import { defineFixtures } from "glimse/reducer";
import type { CompleteFixtures } from "glimse/reducer";

import { attachImagesMachine } from "@/components/studio/attach-images";
import { exportArtMachine } from "@/components/studio/export-art";
import { emptyPixels, paint, PALETTE } from "@/lib/sprite";
import type { Point } from "@/lib/sprite";
import { spriteMachine } from "@/lib/sprite-history";

const ROW: ReadonlyArray<Point> = [[12, 16], [13, 16], [14, 16], [15, 16], [16, 16], [17, 16], [18, 16], [19, 16]];
const drawn = paint(emptyPixels(), ROW, PALETTE[0]);
const longer = paint(drawn, [[12, 17], [13, 17], [14, 17], [15, 17]], PALETTE[0]);

const fixtures = [
  defineFixtures(spriteMachine, {
    idle: { status: "idle", pixels: drawn, past: [emptyPixels()], future: [] },
    stroking: { status: "stroking", pixels: longer, past: [emptyPixels()], future: [], base: drawn },
  } satisfies CompleteFixtures<typeof spriteMachine>),
  defineFixtures(attachImagesMachine, {
    idle: { status: "idle" },
    attaching: { status: "attaching", files: [], overflow: true },
    failed: { status: "failed", error: "sketch.svg is an SVG image. Use a PNG, JPEG, GIF or WebP instead." },
  } satisfies CompleteFixtures<typeof attachImagesMachine>),
  defineFixtures(exportArtMachine, {
    idle: { status: "idle" },
    exporting: { status: "exporting", job: { kind: "all" } },
    failed: { status: "failed", error: "Could not export the zip. The art has errors." },
    partial: { status: "partial", skipped: 2 },
  } satisfies CompleteFixtures<typeof exportArtMachine>),
];

export default fixtures;
