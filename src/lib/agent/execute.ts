// Runs Claude's tool calls in the browser, against the art file and the engine the user is
// looking at.
import { EngineCallError } from "../engine/runtime/client.ts";
import type { BuildState, PreviewImage, PreviewOptions, Rect } from "../engine/runtime/protocol.ts";
import { MAX_ASCII_CHARS, MAX_PREVIEWS, MAX_TRACE_PIXELS } from "./config.ts";
import { base64 } from "./reference.ts";
import { buildReport } from "./report.ts";
import type { ArtOutput, ClientToolName, PreviewOutput, ReferenceImage, StudioTools } from "./tools.ts";
import { trace, traceCode, traceReport } from "./trace.ts";
import type { Pixels } from "./trace.ts";

/** What the tools act on. The studio UI implements it over its own state. */
export interface StudioHost {
  readonly file: string;
  getSource(): string;
  /** Make `source` the art file and wait for its build. */
  applySource(source: string): Promise<BuildState>;
  /** Claude has now seen `source`: it read that text, or wrote it. */
  markSeen(source: string): void;
  /** Questions about the art file as it was last built. */
  readonly engine: {
    preview(name: string, options?: PreviewOptions): Promise<PreviewImage>;
    ascii(name: string, frame?: number, region?: Rect): Promise<string>;
  };
}

/**
 * `host` for one conversation. Once `live` turns false, a tool call still queued from that
 * conversation can no longer change the art file or claim Claude has seen it.
 */
export function hostWhile(host: StudioHost, live: () => boolean): StudioHost {
  return {
    ...host,
    applySource: (source) => (live() ? host.applySource(source) : Promise.reject(new Error("This conversation was closed before the change was made."))),
    markSeen: (source) => {
      if (live()) { host.markSeen(source); }
    },
  };
}

/** The reference images of a conversation. Getting and reading them leaves the art alone, so they are not part of the host. */
export interface References {
  /** Gets an image from the web for Claude to look at. */
  fetch(url: string): Promise<ReferenceImage>;
  /** The images Claude has been shown so far, oldest first. */
  shown(): ReadonlyArray<ReferenceImage>;
  /** The pixels of an image as Claude was shown it. */
  pixels(image: ReferenceImage): Promise<Pixels>;
}
/** The part of `References` that depends on where the studio runs, not on the conversation. */
export type ImageAccess = Pick<References, "fetch" | "pixels">;

export type StudioToolCall = { [N in ClientToolName]: { toolName: N; input: StudioTools[N]["input"] } }[ClientToolName];

export type ToolOutcome = {
  [N in ClientToolName]: { ok: true; toolName: N; output: StudioTools[N]["output"] } | { ok: false; toolName: N; errorText: string };
}[ClientToolName];

const messageOf = (e: unknown) => (e instanceof EngineCallError || e instanceof Error ? e.message : String(e));

/** Upscaled previews of the named assets, as Claude is shown them, with a note for each that cannot be shown. */
export async function previewAssets(host: StudioHost, names: ReadonlyArray<string>, options?: PreviewOptions): Promise<{ previews: Array<PreviewOutput>; notes: Array<string> }> {
  const out: Array<PreviewOutput> = [], notes: Array<string> = [];
  for (const name of names.slice(0, MAX_PREVIEWS)) {
    try {
      const p = await host.engine.preview(name, options);
      out.push({
        name: p.name, w: p.w, h: p.h, scale: p.scale, frames: p.frames, totalFrames: p.totalFrames,
        ...(p.region ? { region: p.region } : null), ...(p.frame === undefined ? null : { frame: p.frame }), png: base64(p.png),
      });
    } catch (error) {
      notes.push(`Could not show '${name}': ${messageOf(error)}`);
    }
  }
  return { previews: out, notes };
}

/** An asset printed as palette keys with x/y rulers, or why it was not: it failed, or it is too long to read at once. */
export async function asciiDump(engine: Pick<StudioHost["engine"], "ascii">, name: string, { frame, region }: { frame?: number; region?: Rect }): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  let text: string;
  try {
    text = await engine.ascii(name, frame, region);
  } catch (error) {
    return { ok: false, error: messageOf(error) };
  }
  if (text.length > MAX_ASCII_CHARS) {
    return { ok: false, error: `'${name}' prints as ${text.length} characters, too much to read at once (the limit is ${MAX_ASCII_CHARS}). Pass region [x, y, w, h] to print the part you need${frame === undefined ? ", and frame to print one frame of an anim" : ""}.` };
  }
  return { ok: true, text };
}

async function applyAndReport(host: StudioHost, source: string, view: Array<string> | undefined): Promise<ArtOutput> {
  const state = await host.applySource(source);
  // Not the file as it is now: the user may have typed while this built.
  host.markSeen(source);
  const { text, assets, errors } = buildReport(state, host.file);
  const shown = state.status === "loaded" && view?.length ? await previewAssets(host, view) : { previews: [], notes: [] };
  return { report: [text, ...shown.notes].join("\n"), assets, errors, previews: shown.previews };
}

/** One exact replacement in a file. */
export type Edit = { old_string: string; new_string: string; replace_all?: boolean };

/** What one edit makes of a file: the file edited, or why the edit does not apply. */
export type Edited =
  | { kind: "edited"; source: string }
  | { kind: "empty" }
  | { kind: "unchanged" }
  | { kind: "absent" }
  | { kind: "repeated"; count: number };
export type EditMiss = Exclude<Edited, { kind: "edited" }>;

/** `edit` applied to `source`. old_string must occur once, or any number of times with replace_all; new_string is taken literally. */
export function applyEdit(source: string, { old_string, new_string, replace_all }: Edit): Edited {
  if (old_string === "") { return { kind: "empty" }; }
  if (old_string === new_string) { return { kind: "unchanged" }; }
  const count = source.split(old_string).length - 1;
  if (count === 0) { return { kind: "absent" }; }
  if (count > 1 && !replace_all) { return { kind: "repeated", count }; }
  return { kind: "edited", source: replace_all ? source.split(old_string).join(new_string) : source.replace(old_string, () => new_string) };
}

/** Why an edit_art call does not apply, as Claude reads it. */
function editArtMiss(miss: EditMiss, file: string): string {
  switch (miss.kind) {
    case "empty":
      return "old_string is empty. Give the exact text to replace, or use write_art to replace the whole file.";
    case "unchanged":
      return "old_string and new_string are the same, so nothing would change.";
    case "absent":
      return `old_string was not found in ${file}. Call read_art and copy the text exactly, including spaces and line breaks.`;
    case "repeated":
      return `old_string occurs ${miss.count} times in ${file}. Add surrounding text to make it unique, or set replace_all.`;
  }
}

/** The file with each line prefixed by its number and a tab, as Claude reads it. */
export function numbered(source: string, file: string, first = 1, last = Infinity): string {
  if (source === "") { return `(${file} is empty)`; }
  return source.split("\n").slice(first - 1, last).map((line, i) => `${String(first + i).padStart(4)}\t${line}`).join("\n");
}

async function run(call: StudioToolCall, host: StudioHost, references: References): Promise<ToolOutcome> {
  const fail = (errorText: string): ToolOutcome => ({ ok: false, toolName: call.toolName, errorText });
  switch (call.toolName) {
    case "write_art":
      return { ok: true, toolName: call.toolName, output: await applyAndReport(host, call.input.source, call.input.view) };
    case "edit_art": {
      const { view, ...edit } = call.input;
      const edited = applyEdit(host.getSource(), edit);
      if (edited.kind !== "edited") { return fail(editArtMiss(edited, host.file)); }
      return { ok: true, toolName: call.toolName, output: await applyAndReport(host, edited.source, view) };
    }
    case "view_assets":
      return { ok: true, toolName: call.toolName, output: await previewAssets(host, call.input.names) };
    case "ascii_asset": {
      const dump = await asciiDump(host.engine, call.input.name, call.input);
      return dump.ok ? { ok: true, toolName: call.toolName, output: dump.text } : fail(dump.error);
    }
    case "read_art": {
      const source = host.getSource();
      host.markSeen(source);
      return { ok: true, toolName: call.toolName, output: numbered(source, host.file) };
    }
    case "fetch_image":
      return { ok: true, toolName: call.toolName, output: await references.fetch(call.input.url) };
    case "trace_reference": {
      const { image, name, keep_backdrop } = call.input;
      const shown = references.shown();
      const reference = shown.findLast((r) => r.source === image);
      if (!reference) {
        const sources = [...new Set(shown.map((r) => r.source))];
        return fail(sources.length > 0 ? `No reference image has the source '${image}'. This conversation has: ${sources.join(", ")}.` : "This conversation has no reference image to trace.");
      }
      const traced = trace(await references.pixels(reference), { keepBackdrop: keep_backdrop, maxPixels: MAX_TRACE_PIXELS });
      const above = host.getSource().trimEnd();
      const output = await applyAndReport(host, `${above}${above === "" ? "" : "\n\n"}${traceCode(traced, name, image)}\n`, [name]);
      // Measured on a traced screenshot: JPEG kept every pixel's place and moved almost half of their colors by a step or two.
      const lossy = reference.mediaType === "image/jpeg" ? ["The studio keeps this reference as a JPEG, which moves colors a step or two: the shapes are the art's own, the colors very near it."] : [];
      return { ok: true, toolName: call.toolName, output: { ...output, report: [traceReport(traced, name, image), ...lossy, output.report].join("\n") } };
    }
  }
}

/**
 * Claude may issue several calls in one step, and they all act on the one art file. The runner
 * executes them strictly in the order they arrive, so two edits never read the same stale source.
 */
export function createToolRunner(host: StudioHost, references: References): (call: StudioToolCall) => Promise<ToolOutcome> {
  let queue: Promise<unknown> = Promise.resolve();
  return (call) => {
    const result = queue.then(() => run(call, host, references).catch((error: unknown): ToolOutcome => ({ ok: false, toolName: call.toolName, errorText: messageOf(error) })));
    queue = result;
    return result;
  };
}
