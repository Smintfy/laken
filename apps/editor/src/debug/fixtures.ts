import { defineFixtures } from "glimse/reducer";
import type { CompleteFixtures } from "glimse/reducer";

import { exportSlotsMachine } from "@/components/board/export-slots";
import { playbackMachine } from "@/components/board/sound-playback";
import { attachImagesMachine } from "@/components/studio/attach-images";
import { exportArtMachine } from "@/components/studio/export-art";
import { toNodeId } from "@/lib/board/doc";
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
  defineFixtures(exportSlotsMachine, {
    idle: { status: "idle" },
    exporting: { status: "exporting", names: null },
    done: { status: "done", written: 3, folder: "assets/sprites", skipped: [{ slot: "worker_walk", why: "is empty" }] },
    failed: { status: "failed", error: "No export folder is set. Set LAKEN_EXPORT_DIR in .env.local to the absolute path of the game's folder, then restart Laken." },
  } satisfies CompleteFixtures<typeof exportSlotsMachine>),
  defineFixtures(playbackMachine, {
    idle: { status: "idle" },
    loading: { status: "loading", node: toNodeId("3f2c9a1e-0000-4000-8000-000000000001"), take: "fixture-take" },
    playing: { status: "playing", node: toNodeId("3f2c9a1e-0000-4000-8000-000000000001"), take: "fixture-take" },
    failed: { status: "failed", node: toNodeId("3f2c9a1e-0000-4000-8000-000000000001"), error: "Could not play: Laken answered 404" },
  } satisfies CompleteFixtures<typeof playbackMachine>),
];

export default fixtures;
