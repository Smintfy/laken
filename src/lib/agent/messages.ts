import { validateUIMessages } from "ai";
import type { DataUIPart, FilePart } from "ai";
import { ART_FILE, KEEP_PREVIEWS, KEEP_REFERENCES, MAX_MESSAGES, PREVIEW_DROP_STEP, REFERENCE_DROP_STEP } from "./config.ts";
import type { Effort } from "./config.ts";
import { DEFAULT_MODEL, isModelId } from "./models.ts";
import type { ModelId } from "./models.ts";
import { referenceCaption, referenceFile, studioDataSchemas, studioMetadata, studioTools } from "./tools.ts";
import type { AttachedArt, PreviewOutput, ReferenceImage, StudioDataTypes, StudioUIMessage, StyleNote } from "./tools.ts";

type Part = StudioUIMessage["parts"][number];

/** What the studio itself puts in a message. Anything else did not come from it. */
const PARTS: Record<string, ReadonlySet<string>> = {
  user: new Set(["text", "data-reference", "data-style", "data-component", "data-art"]),
  assistant: new Set(["text", "reasoning", "step-start", "custom", "dynamic-tool", ...Object.keys(studioTools).map((name) => `tool-${name}`)]),
};
/** Provider records the Anthropic stream adds to every reply, and to one served by a fallback model. */
const CUSTOM_KINDS: ReadonlySet<string> = new Set(["anthropic.message_start", "anthropic.fallback"]);

/**
 * A part of a kind the studio makes, in a shape it never makes. A dynamic tool part only records a
 * call the AI SDK refused (a tool that does not exist, or input that breaks its schema) together with
 * the error Claude reads as its result. An output in one, or one the provider ran, would reach Claude unchecked.
 */
function forged(part: Part): boolean {
  switch (part.type) {
    case "custom":
      return !CUSTOM_KINDS.has(part.kind);
    case "dynamic-tool":
      return part.state !== "output-error" || part.providerExecuted === true;
    default:
      return false;
  }
}

/**
 * The chat history as the browser sent it, checked against the tool, data and metadata schemas.
 * Rejects with a description of the first thing that does not fit. The caller is not trusted:
 * file parts (which the server would fetch), system messages and unknown tools are refused.
 */
export async function parseStudioMessages(messages: unknown): Promise<Array<StudioUIMessage>> {
  if (Array.isArray(messages) && messages.length > MAX_MESSAGES) { throw new Error(`the conversation has more than ${MAX_MESSAGES} messages; duplicate the node to start a fresh conversation from its art`); }
  const parsed = await validateUIMessages<StudioUIMessage>({ messages, tools: studioTools, dataSchemas: studioDataSchemas, metadataSchema: studioMetadata.optional() });
  for (const message of parsed) {
    const allowed = PARTS[message.role];
    if (!allowed) { throw new Error(`a message may come from the user or the assistant, not '${message.role}'`); }
    const stray = message.parts.find((part) => !allowed.has(part.type) || forged(part));
    if (stray) { throw new Error(`${message.role} messages may not contain a '${stray.type === "custom" ? stray.kind : stray.type}' part`); }
  }
  return parsed;
}

/**
 * The model the latest prompt was sent to, or Claude when it names none Laken offers. Every step of
 * a turn resends the history with that prompt as its latest user message, so the whole turn runs on
 * the same model.
 */
export function promptModel(messages: ReadonlyArray<StudioUIMessage>): ModelId {
  const model = messages.findLast((m) => m.role === "user")?.metadata?.model;
  return model !== undefined && isModelId(model) ? model : DEFAULT_MODEL;
}

/** The reasoning effort the latest prompt was sent with, which holds for the whole turn as its model does. None when it picked none. */
export function promptEffort(messages: ReadonlyArray<StudioUIMessage>): Effort | undefined {
  return messages.findLast((m) => m.role === "user")?.metadata?.effort;
}

function searchText(part: Extract<Part, { type: "tool-web_search"; state: "output-available" }>): string {
  const found = part.output.map(({ title, url }, i) => `\n${i + 1}. ${title === null ? url : `${title} ${url}`}`).join("");
  return `\n[Web search for "${part.input.query}"${found === "" ? " found nothing" : `:${found}`}]\n`;
}

/**
 * Claude's web searches as text, for a model on OpenRouter. OpenRouter keeps a search's call but
 * drops its result, and a call with no result is refused, so each finished search becomes a note
 * of its query and the pages it found, which later steps can still fetch images from. Searches
 * that did not finish are left out.
 */
export function withSearchesAsText(messages: Array<StudioUIMessage>): Array<StudioUIMessage> {
  return messages.map((m) => ({
    ...m,
    parts: m.parts.flatMap((part): Array<Part> => {
      if (part.type !== "tool-web_search") { return [part]; }
      return part.state === "output-available" ? [{ type: "text", text: searchText(part) }] : [];
    }),
  }));
}

type ImageKind = "preview" | "reference";

/** Previews and reference images are kept apart, so the previews of one turn cannot push out the references it was asked to work from. */
const BUDGET: Record<ImageKind, { keep: number; step: number }> = {
  preview: { keep: KEEP_PREVIEWS, step: PREVIEW_DROP_STEP },
  reference: { keep: KEEP_REFERENCES, step: REFERENCE_DROP_STEP },
};

/** How many of the oldest images to drop from a history that holds `total`. */
export function imagesToDrop(total: number, { keep, step }: { keep: number; step: number }): number {
  return total < keep + step ? 0 : Math.floor((total - keep) / step) * step;
}

function withPreviews<P extends { output: { previews: Array<PreviewOutput> } }>(part: P, previews: Array<PreviewOutput>): P {
  return { ...part, output: { ...part.output, previews } };
}

/**
 * Offers each image the part holds to `empty`, in order, and returns the part with the ones it
 * answers true for emptied. Images that are already empty are not offered.
 */
function mapImages(part: Part, empty: (kind: ImageKind) => boolean): Part {
  switch (part.type) {
    case "tool-write_art":
    case "tool-edit_art":
    case "tool-trace_reference":
    case "tool-view_assets":
      if (part.state !== "output-available") { return part; }
      return withPreviews(part, part.output.previews.map((p) => (p.png !== "" && empty("preview") ? { ...p, png: "" } : p)));
    case "data-reference":
      return part.data.data !== "" && empty("reference") ? { ...part, data: { ...part.data, data: "" } } : part;
    case "tool-fetch_image":
      return part.state === "output-available" && part.output.data !== "" && empty("reference") ? { ...part, output: { ...part.output, data: "" } } : part;
    default:
      return part;
  }
}

/**
 * Empty the oldest images, keeping their captions. Every image Claude ever saw would otherwise
 * ride along on each request: the request outgrows what a server accepts, and the API limits how
 * many images one request may hold. Images go a step at a time, so the cached prefix of the
 * conversation changes only once per step. The same history always gives the same result.
 */
export function dropOldImages(messages: Array<StudioUIMessage>): Array<StudioUIMessage> {
  const held: Record<ImageKind, number> = { preview: 0, reference: 0 };
  for (const message of messages) {
    for (const part of message.parts) {
      mapImages(part, (kind) => {
        held[kind]++;
        return false;
      });
    }
  }
  const drop: Record<ImageKind, number> = { preview: imagesToDrop(held.preview, BUDGET.preview), reference: imagesToDrop(held.reference, BUDGET.reference) };
  if (drop.preview === 0 && drop.reference === 0) { return messages; }
  return messages.map((message) => ({ ...message, parts: message.parts.map((part) => mapImages(part, (kind) => drop[kind]-- > 0)) }));
}

/** The reference images of a conversation that still hold their data, oldest first: the ones prompts brought, and the ones Claude fetched. */
export function shownReferences(messages: ReadonlyArray<StudioUIMessage>): Array<ReferenceImage> {
  return messages.flatMap((message) => message.parts).flatMap((part) => {
    const image = part.type === "data-reference" ? part.data : part.type === "tool-fetch_image" && part.state === "output-available" ? part.output : undefined;
    return image && image.data !== "" ? [image] : [];
  });
}

export const ART_CHANGED_NOTE =
  `[Studio note: ${ART_FILE} has content you have not seen. The user wrote or edited it by hand, opened another file, ` +
  "or it is left from an earlier session. Call read_art before you change it, and keep their work unless they ask to start over.]";

const styleNoteText = ({ title, text }: StyleNote) =>
  `[Style "${title}" from the user's board. Follow it in this piece and keep it in every later version, unless the user asks otherwise:\n${text}]`;

const componentText = ({ title, source }: AttachedArt) =>
  `[Component "${title}" from the user's board. ${ART_FILE} starts as a copy of its art file, below. Make a new piece from it as the ` +
  "prompt asks: keep what pieces made from this component share, such as body, proportions, palette and animation names, change " +
  "only what the prompt asks for, and name the assets for the new piece.]\n" +
  `\`\`\`js\n${source}\n\`\`\``;

const attachedArtText = ({ title, source }: AttachedArt) =>
  `[Art file "${title}" from another node on the user's board, brought into this prompt. None of it is in ${ART_FILE} yet: copy the ` +
  `definitions you need into ${ART_FILE}, keeping their pixels and colors, and rename asset names that clash with ones already there.]\n` +
  `\`\`\`js\n${source}\n\`\`\``;

/** The note on a prompt sent as run `index` of `of`. The runs cannot see each other, so it is what makes them differ. */
export function variationNote(index: number, of: number): string {
  const reading = index === 1
    ? "give the most direct reading of the request."
    : "keep everything the user asked for, but take a different reading from the most direct one in at least one major choice " +
      "the request leaves open, such as the composition, pose, palette, proportions or mood.";
  return `[Studio note: The user asked for ${of} variations of this request. Each is worked on in its own conversation from the same ` +
    `starting point, and none can see the others. This is variation ${index} of ${of}: ${reading}]`;
}

/**
 * Spell out for Claude what the studio put on a user message: the style it was sent with, the art
 * file of the component it makes a new piece from, the art file of each node brought into it, a
 * caption before each reference image, a note when the art changed, and one when the prompt is a
 * variation. The notes are derived from the stored message every time, so the history Claude sees
 * stays identical from request to request.
 */
export function withStudioNotes(messages: Array<StudioUIMessage>): Array<StudioUIMessage> {
  return messages.map((m) => {
    if (m.role !== "user") { return m; }
    const parts = m.parts.flatMap((part): Array<Part> => {
      switch (part.type) {
        case "data-style":
          return [{ type: "text", text: styleNoteText(part.data) }];
        case "data-component":
          return [{ type: "text", text: componentText(part.data) }];
        case "data-art":
          return [{ type: "text", text: attachedArtText(part.data) }];
        case "data-reference":
          return [{ type: "text", text: referenceCaption(part.data) }, part];
        default:
          return [part];
      }
    });
    const { artChanged, variation } = m.metadata ?? {};
    const notes = [...(artChanged ? [ART_CHANGED_NOTE] : []), ...(variation ? [variationNote(variation.index, variation.of)] : [])];
    return { ...m, parts: [...parts, ...notes.map((text): Part => ({ type: "text", text }))] };
  });
}

/** A reference image in a user message, for `convertToModelMessages`. One that was dropped leaves only its caption. */
export function referenceContent(part: DataUIPart<StudioDataTypes>): FilePart | undefined {
  return part.type === "data-reference" && part.data.data !== "" ? referenceFile(part.data) : undefined;
}
