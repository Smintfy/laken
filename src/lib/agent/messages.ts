import { validateUIMessages } from "ai";
import { ART_FILE, KEEP_PREVIEWS, MAX_MESSAGES, PREVIEW_DROP_STEP } from "./config.ts";
import { studioMetadata, studioTools } from "./tools.ts";
import type { PreviewOutput, StudioUIMessage } from "./tools.ts";

/** What the studio itself puts in a message. Anything else did not come from it. */
const PARTS: Record<string, ReadonlySet<string>> = {
  user: new Set(["text"]),
  assistant: new Set(["text", "reasoning", "step-start", "custom", ...Object.keys(studioTools).map((name) => `tool-${name}`)]),
};
/** Provider records the Anthropic stream adds to every reply, and to one served by a fallback model. */
const CUSTOM_KINDS: ReadonlySet<string> = new Set(["anthropic.message_start", "anthropic.fallback"]);

/**
 * The chat history as the browser sent it, checked against the tool and metadata schemas.
 * Rejects with a description of the first thing that does not fit. The caller is not trusted:
 * file parts (which the server would fetch), system messages and unknown tools are refused.
 */
export async function parseStudioMessages(messages: unknown): Promise<Array<StudioUIMessage>> {
  if (Array.isArray(messages) && messages.length > MAX_MESSAGES) { throw new Error(`the conversation has more than ${MAX_MESSAGES} messages; duplicate the node to start a fresh conversation from its art`); }
  const parsed = await validateUIMessages<StudioUIMessage>({ messages, tools: studioTools, metadataSchema: studioMetadata.optional() });
  for (const message of parsed) {
    const allowed = PARTS[message.role];
    if (!allowed) { throw new Error(`a message may come from the user or the assistant, not '${message.role}'`); }
    const stray = message.parts.find((part) => !allowed.has(part.type) || (part.type === "custom" && !CUSTOM_KINDS.has(part.kind)));
    if (stray) { throw new Error(`${message.role} messages may not contain a '${stray.type === "custom" ? stray.kind : stray.type}' part`); }
  }
  return parsed;
}

/** The previews a finished tool call showed Claude. */
function previews(part: StudioUIMessage["parts"][number]): Array<PreviewOutput> {
  return (part.type === "tool-write_art" || part.type === "tool-edit_art" || part.type === "tool-view_assets") && part.state === "output-available" ? part.output.previews : [];
}

/** The part with its previews replaced, if it is a finished tool call that has them. */
function withPreviews(part: StudioUIMessage["parts"][number], replaced: Array<PreviewOutput>): StudioUIMessage["parts"][number] {
  if ((part.type === "tool-write_art" || part.type === "tool-edit_art" || part.type === "tool-view_assets") && part.state === "output-available") {
    return replacePreviews(part, replaced);
  }
  return part;
}

function replacePreviews<P extends { output: { previews: Array<PreviewOutput> } }>(part: P, previews: Array<PreviewOutput>): P {
  return { ...part, output: { ...part.output, previews } };
}

/** How many of the oldest previews to drop from a history that holds `total`. */
export function previewsToDrop(total: number): number {
  return total < KEEP_PREVIEWS + PREVIEW_DROP_STEP ? 0 : Math.floor((total - KEEP_PREVIEWS) / PREVIEW_DROP_STEP) * PREVIEW_DROP_STEP;
}

/**
 * Empty the oldest preview images, keeping their captions. Every preview Claude ever saw would
 * otherwise ride along on each request: the request outgrows what a server accepts, and the API
 * limits how many images one request may hold. The same history always gives the same result.
 */
export function dropOldPreviews(messages: Array<StudioUIMessage>): Array<StudioUIMessage> {
  const total = messages.reduce((n, m) => n + m.parts.reduce((k, part) => k + previews(part).filter((p) => p.png !== "").length, 0), 0);
  let drop = previewsToDrop(total);
  if (drop === 0) { return messages; }
  return messages.map((message) => ({
    ...message,
    parts: message.parts.map((part) => {
      if (drop === 0 || !previews(part).some((p) => p.png !== "")) { return part; }
      return withPreviews(part, previews(part).map((p) => (p.png !== "" && drop-- > 0 ? { ...p, png: "" } : p)));
    }),
  }));
}

export const ART_CHANGED_NOTE =
  `[Studio note: ${ART_FILE} has content you have not seen. The user wrote or edited it by hand, opened another file, ` +
  "or it is left from an earlier session. Call read_art before you change it, and keep their work unless they ask to start over.]";

/**
 * Spell out for Claude what the studio flagged on a user message. The note is derived from the
 * stored message every time, so the history Claude sees stays identical from request to request.
 */
export function withStudioNotes(messages: Array<StudioUIMessage>): Array<StudioUIMessage> {
  return messages.map((m) =>
    m.role === "user" && m.metadata?.artChanged ? { ...m, parts: [...m.parts, { type: "text", text: ART_CHANGED_NOTE }] } : m);
}
