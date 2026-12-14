// The tools Claude draws with. They have no execute function: the art file and the engine live
// in the browser, so the studio runs each call there (execute.ts) and sends the output back.
// This module is the contract both sides share.
import { tool } from "ai";
import type { InferUITools, UIDataTypes, UIMessage } from "ai";
import { z } from "zod";
import { ART_FILE, MAX_PREVIEWS } from "./config.ts";

const preview = z.object({
  name: z.string(),
  /** Size of the asset in art pixels. */
  w: z.number(),
  h: z.number(),
  /** Screen pixels per art pixel in the image. */
  scale: z.number(),
  /** Animation frames shown side by side; 1 for a still image. */
  frames: z.number(),
  /** Frames in one loop of the asset; 1 when it is still. */
  totalFrames: z.number(),
  /** PNG, base64. Empty once the image has been dropped from an old part of the history. */
  png: z.string(),
});
export type PreviewOutput = z.infer<typeof preview>;

const artOutput = z.object({
  /** Build report: what changed and every error, as Claude reads it. */
  report: z.string(),
  /** Assets in the file after this change. */
  assets: z.number(),
  errors: z.number(),
  previews: z.array(preview),
});
export type ArtOutput = z.infer<typeof artOutput>;

const viewOutput = z.object({
  previews: z.array(preview),
  /** One line per asset that could not be shown. */
  notes: z.array(z.string()),
});
export type ViewOutput = z.infer<typeof viewOutput>;

const view = z.array(z.string()).max(MAX_PREVIEWS).optional()
  .describe(`Names of up to ${MAX_PREVIEWS} assets to preview in the same result, usually the ones this change touches.`);

function previewCaption(p: PreviewOutput): string {
  const frames =
    p.frames > 1 ? `, ${p.frames === p.totalFrames ? `all ${p.frames}` : `${p.frames} of ${p.totalFrames} evenly spaced`} frames side by side`
    : p.totalFrames > 1 ? `, first of ${p.totalFrames} animation frames`
    : "";
  return `${p.name}: ${p.w}x${p.h}${frames}, shown at ${p.scale}x`;
}

function previewParts(p: PreviewOutput) {
  if (p.png === "") { return [{ type: "text" as const, text: `${previewCaption(p)} (image dropped from this old part of the conversation; call view_assets to see it now)` }]; }
  return [
    { type: "text" as const, text: previewCaption(p) },
    { type: "file" as const, mediaType: "image/png", data: { type: "data" as const, data: p.png } },
  ];
}

const content = (text: Array<string>, previews: Array<PreviewOutput>) => ({
  type: "content" as const,
  value: [...text.flatMap((t) => (t ? [{ type: "text" as const, text: t }] : [])), ...previews.flatMap(previewParts)],
});

export const studioTools = {
  write_art: tool({
    description:
      `Replace the whole of ${ART_FILE} with new source and build it. Use it to start a piece or to restructure one. ` +
      "Returns a build report: the assets whose pixels changed and every error with its file:line:col.",
    inputSchema: z.object({
      source: z.string().describe(`The complete new contents of ${ART_FILE}.`),
      view,
    }),
    outputSchema: artOutput,
    toModelOutput: ({ output }) => content([output.report], output.previews),
  }),
  edit_art: tool({
    description:
      `Replace one exact piece of text in ${ART_FILE} and build it. Prefer this for fixes and additions: it is cheaper than ` +
      "rewriting the file and leaves the rest, including the user's own edits, untouched. old_string must match the file " +
      "exactly and occur once; include enough surrounding text to make it unique. Returns the same build report as write_art.",
    inputSchema: z.object({
      old_string: z.string().describe("The exact text to replace."),
      new_string: z.string().describe("The text to put in its place."),
      replace_all: z.boolean().optional().describe("Replace every occurrence instead of requiring exactly one."),
      view,
    }),
    outputSchema: artOutput,
    toModelOutput: ({ output }) => content([output.report], output.previews),
  }),
  view_assets: tool({
    description:
      "Look at built assets as upscaled images. A checkerboard marks transparent pixels; at larger scales there is a grid " +
      "line per art pixel, darker every 8. An anim shows its frames side by side.",
    inputSchema: z.object({ names: z.array(z.string()).min(1).max(MAX_PREVIEWS).describe("Asset names to show.") }),
    outputSchema: viewOutput,
    toModelOutput: ({ output }) => content(output.notes, output.previews),
  }),
  ascii_asset: tool({
    description:
      "Print a built asset as palette keys with x/y rulers ('.' is transparent, '?' a color outside the palette). " +
      "Use it to find exact coordinates for a pixel-level fix. An anim prints every frame unless you pass frame. " +
      "For anything large pass region to print only the part you are working on; an oversized dump is refused.",
    inputSchema: z.object({
      name: z.string().describe("Asset name."),
      frame: z.number().int().min(0).optional().describe("For an anim: print only this frame (0-based)."),
      region: z.tuple([z.number().int(), z.number().int(), z.number().int(), z.number().int()]).optional()
        .describe("Print only this rectangle of the image: [x, y, w, h] in art pixels."),
    }),
    outputSchema: z.string(),
  }),
  read_art: tool({
    description:
      `Read the current ${ART_FILE}. Each line is prefixed with its line number and a tab; the prefix is not part of the file.`,
    inputSchema: z.object({}),
    outputSchema: z.string(),
  }),
};

export type StudioTools = InferUITools<typeof studioTools>;
export type StudioToolName = keyof StudioTools;

export const studioMetadata = z.object({
  /** On user messages: the art file has content the assistant has not seen (hand edits, another file, an earlier session). */
  artChanged: z.boolean().optional(),
  /** On assistant messages: tokens of the latest step. A cacheRead of 0 on a later step means prompt caching broke. */
  usage: z.object({ input: z.number(), output: z.number(), cacheRead: z.number(), cacheWrite: z.number() }).optional(),
});
export type StudioMetadata = z.infer<typeof studioMetadata>;

export type StudioUIMessage = UIMessage<StudioMetadata, UIDataTypes, StudioTools>;
