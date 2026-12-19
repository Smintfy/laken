// Only the tool factories: the browser loads this module, and the provider itself would add about 38 KB of gzipped JS.
import { anthropicTools } from "@ai-sdk/anthropic/internal";
import { tool } from "ai";
import type { InferUITools, UIMessage } from "ai";
import { z } from "zod";
import { paletteColorSchema } from "../board/palette.ts";
import { ART_FILE, EFFORTS, MAX_ATTACHED_SOURCE, MAX_ATTACHED_TITLE, MAX_PALETTE_COLORS, MAX_PALETTE_TITLE, MAX_PREVIEWS, MAX_REFERENCE_BYTES, MAX_REFERENCE_SOURCE, MAX_SOUND_TITLE, MAX_STYLE_TEXT, MAX_STYLE_TITLE, VARIATIONS, WEB_SEARCHES } from "./config.ts";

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
  /** The part of the asset shown, [x, y, w, h], when only a region was asked for. */
  region: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
  /** The one animation frame shown, when only one was asked for. */
  frame: z.number().optional(),
  /** PNG, base64. Empty once the image has been dropped from an old part of the history. */
  png: z.string(),
});
export type PreviewOutput = z.infer<typeof preview>;

const referenceImage = z.object({
  /** The attached file's name, or the URL the image came from. */
  source: z.string().min(1).max(MAX_REFERENCE_SOURCE),
  /** Size of the original image in pixels. */
  w: z.number().int().positive(),
  h: z.number().int().positive(),
  /** Image pixels per original pixel: above 1 when a small image was enlarged, below 1 when a large one was shrunk. */
  scale: z.number().positive(),
  mediaType: z.enum(["image/png", "image/jpeg"]),
  /** Base64. Empty once the image has been dropped from an old part of the history. */
  data: z.union([z.literal(""), z.base64().max(Math.ceil(MAX_REFERENCE_BYTES / 3) * 4)]),
});
export type ReferenceImage = z.infer<typeof referenceImage>;

const styleNote = z.object({
  title: z.string().max(MAX_STYLE_TITLE),
  text: z.string().min(1).max(MAX_STYLE_TEXT),
});
export type StyleNote = z.infer<typeof styleNote>;

const paletteNote = z.object({
  title: z.string().max(MAX_PALETTE_TITLE),
  colors: z.array(paletteColorSchema).min(1).max(MAX_PALETTE_COLORS),
  seeded: z.boolean(),
});
export type PaletteNote = z.infer<typeof paletteNote>;

const attachedArt = z.object({
  title: z.string().max(MAX_ATTACHED_TITLE),
  source: z.string().min(1).max(MAX_ATTACHED_SOURCE),
});
export type AttachedArt = z.infer<typeof attachedArt>;

const soundNote = z.object({
  title: z.string().max(MAX_SOUND_TITLE),
  definition: z.record(z.string(), z.unknown()),
  facts: z.object({ seconds: z.number(), peak: z.number(), rms: z.number(), clips: z.boolean() }),
});
export type SoundNote = z.infer<typeof soundNote>;

/** On a retry's user message: how the run before it ended. A user message needs a part, and a retry may carry no text. */
const retryNote = z.discriminatedUnion("after", [
  z.object({ after: z.literal("failed"), error: z.string() }),
  z.object({ after: z.enum(["stopped", "interrupted"]) }),
]);
export type RetryNote = z.infer<typeof retryNote>;

const artOutput = z.object({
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

export function previewCaption(p: PreviewOutput): string {
  const frames =
    p.frame !== undefined ? (p.totalFrames > 1 ? `, frame ${p.frame} of ${p.totalFrames}` : "")
    : p.frames > 1 ? `, ${p.frames === p.totalFrames ? `all ${p.frames}` : `${p.frames} of ${p.totalFrames} evenly spaced`} frames side by side`
    : p.totalFrames > 1 ? `, first of ${p.totalFrames} animation frames`
    : "";
  const region = p.region ? `, region x ${p.region[0]}..${p.region[0] + p.region[2] - 1}, y ${p.region[1]}..${p.region[1] + p.region[3] - 1}` : "";
  return `${p.name}: ${p.w}x${p.h}${frames}${region}, shown at ${p.scale}x`;
}

function previewParts(p: PreviewOutput) {
  if (p.png === "") { return [{ type: "text" as const, text: `${previewCaption(p)} (image dropped from this old part of the conversation; call view_assets to see it now)` }]; }
  return [
    { type: "text" as const, text: previewCaption(p) },
    { type: "file" as const, mediaType: "image/png", data: { type: "data" as const, data: p.png } },
  ];
}

/** What Claude reads before a reference image, or instead of it once it was dropped. `again` says how to get a dropped one back. */
export function referenceCaption(r: ReferenceImage, again = ""): string {
  const shown = r.scale < 1 ? `shrunk to ${Number(r.scale.toPrecision(2))}x` : `shown at ${r.scale}x`;
  const dropped = r.data === "" ? ` (image dropped from this old part of the conversation${again})` : "";
  return `Reference image ${r.source}: ${r.w}x${r.h}, ${shown}${dropped}`;
}

export const referenceFile = (r: ReferenceImage) => ({ type: "file" as const, mediaType: r.mediaType, data: { type: "data" as const, data: r.data } });

const content = (text: Array<string>, previews: Array<PreviewOutput>) => ({
  type: "content" as const,
  value: [...text.flatMap((t) => (t ? [{ type: "text" as const, text: t }] : [])), ...previews.flatMap(previewParts)],
});

/** The tools of an art request, in the order the model is given them. */
export const artTools = {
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
  fetch_image: tool({
    description:
      "Fetch an image from the web to use as a reference: a direct link to an image, or a web page, whose preview image " +
      "(og:image) is taken. Only fetch URLs that appear in the conversation. Returns the image with its source, its original " +
      "size and the scale it is shown at.",
    inputSchema: z.object({ url: z.string().describe("The http or https address of the image, or of a page that shows it.") }),
    outputSchema: referenceImage,
    toModelOutput: ({ output }) => ({
      type: "content",
      value: [
        { type: "text", text: referenceCaption(output, "; call fetch_image to see it again") },
        ...(output.data === "" ? [] : [referenceFile(output)]),
      ],
    }),
  }),
  trace_reference: tool({
    description:
      `Read the pixel art in a reference image and add it to ${ART_FILE} as a sprite: the same pixels and colors, which looking ` +
      "at the image cannot give you. It works on pixel art at any zoom, such as a screenshot, and finds the grid the art was " +
      "enlarged on. A flat backdrop around the art, one color in all four corners, is made transparent and cropped away. " +
      `It appends the traced colors as a pal() and the sprite as a grid at the end of ${ART_FILE}, so nothing above changes, and ` +
      "builds. Returns what it read, the build report and a preview. It fails with the reason when the image is not pixel art.",
    inputSchema: z.object({
      image: z.string().describe("The reference to trace: its source exactly as its caption gives it, a file name or a URL."),
      name: z.string().min(1).describe("A name for the sprite, not used in the file yet."),
      keep_backdrop: z.boolean().optional().describe("Keep the whole image, for a scene whose corners are part of the art."),
    }),
    outputSchema: artOutput,
    toModelOutput: ({ output }) => content([output.report], output.previews),
  }),
  // Not a later version: their dynamic filtering runs code_execution calls, which reach the chat as
  // dynamic tool parts that parseStudioMessages refuses.
  web_search: anthropicTools.webSearch_20250305({ maxUses: WEB_SEARCHES }),
};

/** Offered beside the art tools for the whole of a run on a new piece with nothing to build on. It works only while the piece holds no art. */
export const handOffTools = {
  make_sound: tool({
    description:
      "Turn this new piece into a sound effect. Call it first, before you draw anything, when the user is asking for a sound " +
      "effect or a jingle, something the game plays rather than shows. Laken turns the node into a blank sound node, and the " +
      "next step gives you the guide and the tool to write the sound. Never call it for a picture, even a picture of something " +
      "that makes a noise.",
    inputSchema: z.object({}),
    outputSchema: z.string(),
  }),
};

/** The tools of a sound request. */
export const soundTools = {
  write_sound: tool({
    description:
      "Write the sound: Laken checks the definition, renders it once into a WAV and keeps it in this sound node, in place of " +
      "the sound it held. Returns what the render measured, in one line: its length, peak, RMS and whether it clips. A " +
      "definition that does not fit fails with each problem as `path: what is wrong`, and a silent render fails: neither " +
      "stores anything.",
    inputSchema: z.object({
      definition: z.record(z.string(), z.unknown()).describe(
        "The sound as the guide describes it: one layer ({ source, filter, envelope, gain, delay, lfo, effects }) or several ({ layers: [...], effects }).",
      ),
    }),
    outputSchema: z.string(),
  }),
};

/** Every tool a conversation may hold a call to: a node's history can span art and sound requests. */
export const studioTools = { ...artTools, ...handOffTools, ...soundTools };

export type StudioTools = InferUITools<typeof studioTools>;
export type StudioToolName = keyof StudioTools;
/** The tools the browser runs. Anthropic runs the others and returns their results in the same reply. */
export type ClientToolName = { [N in StudioToolName]: (typeof studioTools)[N] extends { isProviderExecuted: true } ? never : N }[StudioToolName];

/** What one request is for, which picks its system prompt and tools: an art node, offered the hand-off to a sound or not, or a sound node. */
export const runAskSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("art"), handOff: z.boolean() }),
  z.object({ kind: z.literal("sound") }),
]);
export type RunAsk = z.infer<typeof runAskSchema>;

export const studioMetadata = z.object({
  /** On user messages: the art file has content the assistant has not seen (hand edits, another file, an earlier session). */
  artChanged: z.boolean().optional(),
  /** On user messages: the reasoning effort the prompt was sent with. */
  effort: z.enum(EFFORTS).optional(),
  /** On user messages: the model the prompt was sent to. Any string, so a prompt to a model Laken no longer offers still parses. */
  model: z.string().max(100).optional(),
  /** On user messages: the prompt starts a new piece that may be art or a sound, for the model to decide. */
  undecided: z.boolean().optional(),
  /** On user messages: the prompt was sent as `of` runs, and this is run `index`, counted from 1. */
  variation: z.object({ index: z.number().int().min(1), of: z.number().int().min(2).max(Math.max(...VARIATIONS)) })
    .refine((v) => v.index <= v.of, "a variation's index is at most its count").optional(),
  /** On assistant messages: tokens of the latest step. A cacheRead of 0 on a later step means prompt caching broke. */
  usage: z.object({ input: z.number(), output: z.number(), cacheRead: z.number(), cacheWrite: z.number() }).optional(),
});
export type StudioMetadata = z.infer<typeof studioMetadata>;

export type StudioDataTypes = { reference: ReferenceImage; style: StyleNote; palette: PaletteNote; art: AttachedArt; component: AttachedArt; sound: SoundNote; retry: RetryNote };
export const studioDataSchemas = { reference: referenceImage, style: styleNote, palette: paletteNote, art: attachedArt, component: attachedArt, sound: soundNote, retry: retryNote };

export type StudioUIMessage = UIMessage<StudioMetadata, StudioDataTypes, StudioTools>;
