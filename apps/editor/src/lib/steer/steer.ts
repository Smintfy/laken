import SOUND_GUIDE from "@laken/sound/docs/guide.md" with { type: "text" };
import type { EngineClientApi } from "@laken/engine/runtime/client";
import { CHECKS } from "@laken/engine/core/validate";
import type { BuildState, EngineBuild, Rect, ValidateAgainst, ViewImage, ViewOptions, ViewPart } from "@laken/engine/runtime/protocol";
import { ART_FILE, MAX_PALETTE_COLORS } from "../agent/config.ts";
import type { Effort } from "../agent/config.ts";
import { applyEdit, asciiDump, numbered } from "../agent/execute.ts";
import type { EditMiss } from "../agent/execute.ts";
import { base64 } from "../agent/reference.ts";
import { buildReport } from "../agent/report.ts";
import { promptEffort, promptModel } from "../agent/messages.ts";
import { DEFAULT_MODEL, MODELS, effortFor } from "../agent/models.ts";
import type { ModelCatalog } from "../agent/models.ts";
import { paletteCode } from "../agent/palette-note.ts";
import { attachedProblem, promptPalette } from "../board/attach.ts";
import type { AgentBoard as Board, AgentRuns as Runs, AgentStore as BoardStore, BoardSnapshot } from "../board/agent-board.ts";
import type { ArtNode, ArtVersion, BoardDoc, BoardNode, NodeId, PageId, SlotFill, SlotName, SoundNode } from "../board/doc.ts";
import { isBlankSound, talks } from "../board/doc.ts";
import { planPrompt } from "../board/prompt-kind.ts";
import { findPage, promptPage } from "../board/pages.ts";
import { NO_COLORS, hexSchema, hexesIn, linkedArt, linkedPalette, mostUsed, rewritten, startsFromPalette, withColors } from "../board/palette.ts";
import { revOf } from "../board/revision.ts";
import type { Rev } from "../board/revision.ts";
import { MAX_VERSIONS } from "../board/versions.ts";
import type { ProjectEntry, ProjectId } from "../board/projects.ts";
import type { Run } from "../board/runs.ts";
import { exportedNames, slotFiles } from "../board/slot-files.ts";
import { fillTarget, findSlot, sameSlotName, slotLabel, slotsNamed, soundSlotName } from "../board/slots.ts";
import { factsLine, soundLength } from "../board/sound-facts.ts";
import { artStatus, retryable } from "../board/status.ts";
import type { ArtStudio } from "../studio/art-studio.ts";
import { mainAsset } from "../studio/selection.ts";
import { opens } from "../board/view.ts";
import type { SteerCall, SteerInput, SteerResult, SteerAnswer } from "./contract.ts";
import { definitionsOf, recall, remember } from "./memory.ts";
import { artHeader, checkLine, fillText, named, paletteCheckText, paletteLines, plural, readBoard, slotsOutline, soundLines, styleLine } from "./outline.ts";

type Content = SteerResult["content"];

export interface Desk {
  board(): Promise<Board>;
  /** The projects in list order, the open one, and the ones a model works in. Null while they are not read yet. */
  projects(): { list: ReadonlyArray<ProjectEntry>; current: ProjectId; working: ReadonlySet<ProjectId> } | null;
  /** Opens project `id`, which is listed. */
  open(id: ProjectId): Promise<void>;
  catalog(): Promise<ModelCatalog>;
}
interface Want {
  assets?: ReadonlyArray<string>;
  as: "image" | "text" | "stats";
  view: ViewOptions;
  source: NonNullable<SteerInput<"look">["source"]>;
}

const AT_A_GLANCE: Want = { as: "image", view: { layout: "auto", rulers: true, onion: false }, source: false };

const text = (lines: ReadonlyArray<string>) => ({ type: "text" as const, text: lines.join("\n") });
const answer = (...lines: Array<string>): SteerResult => ({ content: [text(lines)] });
const refuse = (reason: string): SteerResult => ({ content: [text([reason])], isError: true });

const SOUND_WORKS = "For a sound, prompt makes sounds from it, write_sound writes one, look gives its facts and definition, fill_slot and export take its WAV, and duplicate, remove, move_to_page and show work on it.";

const forSound = (node: BoardNode) => (node.kind === "sound" ? ` ${SOUND_WORKS}` : "");

function missing(doc: BoardDoc, ids: ReadonlyArray<NodeId>): SteerResult | null {
  const gone = [...new Set(ids)].filter((id) => doc.nodes[id] === undefined);
  if (gone.length === 0) { return null; }
  return refuse(`${gone.length === 1 ? "Node" : "Nodes"} ${gone.join(", ")} ${gone.length === 1 ? "is" : "are"} not on the board. Call read_board for the nodes it has.`);
}

function missingPage(doc: BoardDoc, page: PageId | undefined): SteerResult | null {
  if (page === undefined || findPage(doc, page)) { return null; }
  return refuse(`Page ${page} is not on the board. Call read_board for the pages it has.`);
}

const pageNamed = (doc: BoardDoc, id: PageId) => `page ${id} ${JSON.stringify(findPage(doc, id)?.title ?? "")}`;

const onPageText = (doc: BoardDoc, id: PageId) => (doc.pages.length > 1 ? ` on ${pageNamed(doc, id)}` : "");

function offPage(doc: BoardDoc, from: NodeId | null, page: PageId | undefined): string | null {
  const parent = from === null ? undefined : doc.nodes[from];
  if (parent === undefined || page === undefined || parent.page === page) { return null; }
  return `${named(parent)} is on ${pageNamed(doc, parent.page)}, and the nodes made from it go there. Leave page out, or give page: ${parent.page}`;
}

function effortLines(label: string, wanted: Effort | undefined, runsAt: Effort | undefined): Array<string> {
  return wanted !== undefined && runsAt !== wanted ? [`${label} does not offer effort ${wanted}, so it ran at ${runsAt === undefined ? "its own default" : `effort ${runsAt}`}.`] : [];
}

function settled(runs: Runs, ids: ReadonlyArray<NodeId>, seconds: number): Promise<void> {
  const working = () => ids.some((id) => runs.getSnapshot().get(id)?.state.status === "working");
  if (seconds === 0 || !working()) { return Promise.resolve(); }
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      stop();
      resolve();
    };
    const timer = setTimeout(done, seconds * 1000);
    const stop = runs.subscribe(() => { if (!working()) { done(); } });
  });
}

const LOOK_COUNT_SECONDS = 5;
const LINK_COUNT_SECONDS = 30;

function counted(board: Board, ids: ReadonlyArray<NodeId>, seconds: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => { timer = setTimeout(resolve, seconds * 1000); });
  return Promise.race([board.colorCounts.settled(ids), late]).finally(() => clearTimeout(timer));
}

async function withBuild<T>(board: Board, id: NodeId, work: (studio: ArtStudio, build: BuildState | null) => Promise<T>): Promise<T> {
  const lease = board.studios.acquire(id);
  const { studio } = lease;
  try {
    await new Promise<void>((resolve) => {
      const check = () => {
        if (studio.getSnapshot().building) { return; }
        stop();
        resolve();
      };
      const stop = studio.subscribe(check);
      check();
    });
    return await work(studio, studio.getSnapshot().build);
  } finally {
    lease.release();
  }
}

function buildLines(build: BuildState | null): Array<string> {
  if (build === null) { return []; }
  if (build.status === "failed") { return [`${ART_FILE} did not load: ${build.error.message}`]; }
  const assets = build.assets.map((a) => `${a.kind} ${a.name}${a.result.ok ? ` ${a.result.w}x${a.result.h}${a.result.frames > 0 ? `, ${a.result.frames} frames` : ""}` : ""}`);
  const errors = [...build.assets, ...build.sheets].flatMap((a) => (a.result.ok ? [] : [`error: ${a.result.error.message}`]));
  return [`Assets: ${assets.length > 0 ? assets.join("; ") : "none"}.`, ...errors];
}

async function artReport(board: Board, node: ArtNode, want: Want, label: string | null): Promise<Shown> {
  const status = artStatus(node.data, board.runs.getSnapshot().get(node.id)?.state);
  if (status.kind === "working") { return { blocks: [text([artHeader(node, status), "Still working. Call look with wait_seconds to wait for it."])], parts: [] }; }
  return withBuild(board, node.id, async (studio, build) => {
    const header = artHeader(node, status, build ? buildReport(build, ART_FILE) : node.data.built);
    const source = studio.host.getSource();
    const built = studio.builtSource();
    const main = build?.status === "loaded" ? mainAsset(build.assets) : undefined;
    const names = want.assets ?? (main ? [main.name] : []);
    const shown = built === null || names.length === 0 ? { blocks: [], notes: [], parts: [] }
      : label !== null ? { blocks: [], notes: [], parts: names.map((name) => ({ source: built, name, label: label === "" ? name : `${label} ${name}` })) }
      : await showAssets(board.client, built, names, want);
    return {
      blocks: [
        text([header, `rev ${revOf(source)}`, ...(status.kind === "done" ? [`${status.model}: ${status.reply}`] : []), ...buildLines(build), ...checked(board, node.id), ...shown.notes]),
        ...shown.blocks,
        ...(want.source === false ? [] : [text(await sourceLines(board, node.id, source, want.source))]),
      ],
      parts: shown.parts,
    };
  });
}

function checked(board: Board, id: NodeId): Array<string> {
  const { doc } = board.store.getSnapshot();
  const node = doc.nodes[id];
  const line = node?.kind === "art" ? paletteCheckText(doc, node) : null;
  return line === null ? [] : [line];
}

async function sourceLines(board: Board, id: NodeId, source: string, want: Exclude<Want["source"], false>): Promise<Array<string>> {
  if (want === true) { return [`${ART_FILE}:`, numbered(source, ART_FILE)]; }
  const total = source.split("\n").length;
  const span = (first: number, last: number, what: string) => [`${ART_FILE}, lines ${first} to ${last} of ${total}${what}:`, numbered(source, ART_FILE, first, last)];
  if ("lines" in want) {
    const first = Math.min(...want.lines), last = Math.min(total, Math.max(...want.lines));
    return first > total ? [`${ART_FILE} has ${total} lines, so it has no line ${first}.`] : span(first, last, "");
  }
  const definitions = await definitionsOf(board, id, source);
  const found = want.assets.flatMap((name) => {
    const def = definitions.find((d) => d.name === name);
    if (def?.lines === undefined) { return []; }
    return [{ name, lines: def.lines, verb: "defining" }, ...(def.retouched ?? []).map((lines) => ({ name, lines, verb: "retouching" }))];
  });
  const unknown = want.assets.filter((name) => !found.some((f) => f.name === name));
  const spans = Map.groupBy(found.toSorted((a, b) => a.lines[0] - b.lines[0]), (f) => f.lines.join("-"));
  return [
    ...[...spans.values()].flatMap((of) => span(of[0].lines[0], of[0].lines[1], `, ${of[0].verb} ${[...new Set(of.map((f) => f.name))].join(", ")}`)),
    ...(unknown.length > 0 ? [`Not defined in ${ART_FILE}: ${unknown.join(", ")}.`] : []),
  ];
}

type Shown = { blocks: Content; parts: Array<ViewPart> };

async function showAssets(client: EngineClientApi, source: string, names: ReadonlyArray<string>, want: Want): Promise<Shown & { notes: Array<string> }> {
  switch (want.as) {
    case "image": {
      const { images, notes } = await client.view(names.map((name) => ({ source, name, label: "" })), want.view);
      return { blocks: images.flatMap(imageBlocks), notes, parts: [] };
    }
    case "text":
      return { ...(await dumps(client, source, names, want.view)), parts: [] };
    case "stats":
      return { ...(await stats(client, source, names, want.view.frames)), parts: [] };
  }
}

const imageBlocks = (image: ViewImage): Content => [text([image.caption]), { type: "image", mimeType: "image/png", data: base64(image.png) }];

async function dumps(client: EngineClientApi, source: string, names: ReadonlyArray<string>, { frames, region }: ViewOptions): Promise<{ blocks: Content; notes: Array<string> }> {
  const engine = { ascii: (name: string, frame?: number, cut?: Rect) => client.ascii(source, name, frame, cut) };
  const asked = names.flatMap((name) => (frames ?? [undefined]).map((frame) => ({ name, frame })));
  const printed = await Promise.all(asked.map(async ({ name, frame }) => ({ name, dump: await asciiDump(engine, name, { frame, region }) })));
  return {
    blocks: printed.flatMap(({ name, dump }) => (dump.ok ? [text([`${name}, as palette keys:`, dump.text])] : [])),
    notes: printed.flatMap(({ name, dump }) => (dump.ok ? [] : [`Could not print '${name}': ${dump.error}`])),
  };
}

async function stats(client: EngineClientApi, source: string, names: ReadonlyArray<string>, frames: Array<number> | undefined): Promise<{ blocks: Content; notes: Array<string> }> {
  const counted = await Promise.allSettled(names.map((name) => client.stats(source, name, frames)));
  const lines = counted.flatMap((c) => (c.status === "fulfilled" ? [JSON.stringify(c.value)] : []));
  const notes = counted.flatMap((c, i) => (c.status === "rejected" ? [`Could not count '${names[i]}': ${c.reason instanceof Error ? c.reason.message : String(c.reason)}`] : []));
  return { blocks: lines.length > 0 ? [text(lines)] : [], notes };
}

async function reports(board: Board, ids: ReadonlyArray<NodeId>, want: Want): Promise<Content> {
  const unique = [...new Set(ids)];
  const { doc } = board.store.getSnapshot();
  const runs = board.runs.getSnapshot();
  await counted(board, unique.filter((id) => linkedPalette(doc, id) !== null && !working(runs, id)), LOOK_COUNT_SECONDS);
  const sheet = want.as === "image" && want.view.layout === "sheet";
  const each = await Promise.all(unique.map(async (id): Promise<Shown> => {
    const node = board.store.getSnapshot().doc.nodes[id];
    if (!node) { return { blocks: [text([`Node ${id} is no longer on the board.`])], parts: [] }; }
    if (node.kind === "style") { return { blocks: [text([styleLine(node)])], parts: [] }; }
    if (node.kind === "palette") { return { blocks: [text(paletteLines(board.store.getSnapshot().doc, node))], parts: [] }; }
    if (node.kind === "sound") { return { blocks: [text(soundLines(node, artStatus(node.data, board.runs.getSnapshot().get(id)?.state)))], parts: [] }; }
    return artReport(board, node, want, sheet ? (unique.length > 1 ? id.slice(0, 8) : "") : null);
  }));
  const parts = each.flatMap((r) => r.parts);
  if (parts.length === 0) { return each.flatMap((r) => r.blocks); }
  const { images, notes } = await board.client.view(parts, want.view);
  return [...each.flatMap((r) => r.blocks), ...(notes.length > 0 ? [text(notes)] : []), ...images.flatMap(imageBlocks)];
}

async function boardRead(desk: Desk, board: Board, { detail, search, selected, branch, page, since }: SteerInput<"read_board">): Promise<string> {
  const arts = Object.values(board.store.getSnapshot().doc.nodes).filter((n) => n.kind === "art");
  const definitions = new Map(await Promise.all(arts.map(async (n) => [n.id, n.data.built?.assets === 0 ? [] : await definitionsOf(board, n.id, n.data.source)] as const)));
  const query = { detail, search, selected, branch, page, since: since === undefined ? undefined : { cursor: since, prints: recall(board, since) ?? "unknown" as const } };
  const { header, records, prints } = readBoard(board.store.getSnapshot(), board.runs.getSnapshot(), definitions, query);
  const projects = desk.projects();
  const listed = projects
    ? projects.list.map((p) => ({ id: p.id, title: p.title, ...(p.id === projects.current && { open: true }), ...(projects.working.has(p.id) && { working: true }) }))
    : [];
  return [JSON.stringify({ projects: listed, ...header, cursor: remember(board, prints) }), ...records.map((record) => JSON.stringify(record))].join("\n");
}

const working = (runs: ReadonlyMap<NodeId, Run>, id: NodeId) => runs.get(id)?.state.status === "working";

const MAX_BROKEN = 3;

type Canvas =
  | { kind: "in place"; node: ArtNode; title: string | undefined }
  | { kind: "new"; from: BoardNode | null; title: string; attached: ReadonlyArray<NodeId>; page: PageId };

function canvasOf(snapshot: BoardSnapshot, runs: ReadonlyMap<NodeId, Run>, input: SteerInput<"draw">, node: BoardNode | undefined, parent: BoardNode | null): Canvas | string {
  const { doc } = snapshot;
  const { from = null, title, attached = [] } = input;
  if (node !== undefined) {
    const { id } = node;
    if (input.from !== undefined || input.attached !== undefined || input.page !== undefined) { return "with node, draw changes that node in place, so leave from, attached and page out."; }
    if (node.kind === "sound") { return `${named(node)} is a sound, and draw writes art. ${SOUND_WORKS}`; }
    if (node.kind !== "art") { return `${named(node)} is a ${node.kind}; write_${node.kind} changes a ${node.kind}. To draw a new piece in it, give from: ${id}.`; }
    if (working(runs, id)) { return `${named(node)} is still working, and draw never changes a node a prompt made. Once it is done, draw from it with from: ${id}.`; }
    if (node.data.turn.length > 0) { return `${named(node)} was made by a prompt, and draw never changes a node a prompt made. Draw from it with from: ${id} instead.`; }
    return { kind: "in place", node, title };
  }
  if (parent?.kind === "sound") { return `${named(parent)} is a sound, and art is not drawn from a sound. ${SOUND_WORKS}`; }
  if (title === undefined) { return "a new node needs a title. Give title, or node to change a node no prompt made in place."; }
  if (parent !== null && working(runs, parent.id)) { return `${named(parent)} is still working. Call look with wait_seconds to wait for it.`; }
  const off = offPage(doc, from, input.page);
  if (off !== null) { return `${off}.`; }
  const page = promptPage(snapshot, from, input.page);
  const problem = attachedProblem(doc, from, attached, page);
  if (problem !== null) { return `${problem}.`; }
  return { kind: "new", from: parent, title, attached, page };
}

function drawMiss(miss: EditMiss): string {
  switch (miss.kind) {
    case "empty":
      return "old_string is empty. Give the exact text to replace, or give source to replace the whole file.";
    case "unchanged":
      return "old_string and new_string are the same, so nothing would change.";
    case "absent":
      return `old_string was not found in ${ART_FILE}. Call look with source and copy the text exactly, including spaces and line breaks.`;
    case "repeated":
      return `old_string occurs ${miss.count} times in ${ART_FILE}. Add surrounding text to make it unique, or set replace_all.`;
  }
}

async function drawnSource(board: Board, base: string, { source, edits, ops }: SteerInput<"draw">): Promise<{ source: string } | { problem: string }> {
  if ([source, edits, ops].filter((given) => given !== undefined).length !== 1) { return { problem: `give one of source, the whole ${ART_FILE}; edits to it; or ops on its assets.` }; }
  if (source !== undefined) { return { source }; }
  if (base === "") { return { problem: `${ART_FILE} is empty, so there is nothing to edit. Give source instead.` }; }
  if (edits === undefined) { return board.client.retouch(base, ops ?? []); }
  let next = base;
  for (const [i, edit] of edits.entries()) {
    const edited = applyEdit(next, edit);
    if (edited.kind !== "edited") { return { problem: `edit ${i + 1} of ${edits.length}: ${drawMiss(edited)}` }; }
    next = edited.source;
  }
  return { source: next };
}

function drawOn(store: BoardStore, canvas: Canvas): NodeId {
  return canvas.kind === "new" ? store.branch(canvas.from?.id ?? null, canvas.title, 1, canvas.attached, canvas.page)[0] : canvas.node.id;
}

function stale(node: ArtNode, rev: Rev): string | null {
  const now = revOf(node.data.source);
  return now === rev ? null : `${named(node)} has changed since rev ${rev}: it is ${now} now. Call look with source to read it again, or history for who changed it.`;
}

interface InPlace { expected: string; title?: string }

type Written = { kind: "written"; content: Content } | { kind: "changed meanwhile" };

async function writeArt(board: Board, id: NodeId, source: string, done: string, assets: ReadonlyArray<string> | undefined, inPlace?: InPlace): Promise<Written> {
  const written = await withBuild(board, id, async (studio): Promise<Written> => {
    if (inPlace !== undefined && studio.host.getSource() !== inPlace.expected) { return { kind: "changed meanwhile" }; }
    if (inPlace?.title !== undefined) { board.store.dispatch({ type: "art/patch", id, patch: { title: inPlace.title } }); }
    const state = await studio.apply(source, "agent");
    const main = state.status === "loaded" ? mainAsset(state.assets) : undefined;
    const names = assets ?? (main ? [main.name] : []);
    const shown = state.status === "loaded" && names.length > 0 ? await showAssets(board.client, source, names, AT_A_GLANCE) : { blocks: [], notes: [] };
    return { kind: "written", content: [text([done, `rev ${revOf(source)}`, buildReport(state, ART_FILE).text, ...shown.notes]), ...shown.blocks] };
  });
  await board.store.flush();
  return written;
}

const failing = (build: EngineBuild) => (build.status === "loaded" ? [...build.assets, ...build.sheets].flatMap((a) => (a.result.ok ? [] : [{ name: a.name, message: a.result.error.message }])) : []);

async function breaks(board: Board, base: string, source: string): Promise<Array<string>> {
  const [before, after] = await Promise.all([board.client.build(base), board.client.build(source)]);
  if (after.status === "failed") { return [after.error.message]; }
  const was = new Set(failing(before).map((f) => f.name));
  const now = failing(after).filter((f) => !was.has(f.name)).map((f) => f.message);
  return now.length > MAX_BROKEN ? [...now.slice(0, MAX_BROKEN), `and ${now.length - MAX_BROKEN} more`] : now;
}

const changedMeanwhile = (what: string, node: string) => refuse(`${what}: ${node} changed while its build ran. Call look with source to read it again.`);

async function draw(board: Board, input: SteerInput<"draw">): Promise<SteerResult> {
  const { store, runs } = board;
  const { doc } = store.getSnapshot();
  const refused = missing(doc, [input.node, input.from].filter((id) => id !== undefined && id !== null)) ?? missingPage(doc, input.page);
  if (refused) { return refused; }
  const from = input.from ?? null;
  const canvas = canvasOf(store.getSnapshot(), runs.getSnapshot(), input, input.node === undefined ? undefined : doc.nodes[input.node], from === null ? null : doc.nodes[from]);
  if (typeof canvas === "string") { return refuse(`Nothing was drawn: ${canvas}`); }
  const start = canvas.kind === "in place" ? canvas.node : canvas.from?.kind === "art" ? canvas.from : null;
  if (input.rev !== undefined) {
    const problem = start === null ? "this draw starts from no art, so there is no rev to check. Leave rev out." : stale(start, input.rev);
    if (problem !== null) { return refuse(`Nothing was drawn: ${problem}`); }
  }
  const begun = start?.data.source ?? "";
  const seeded = canvas.kind === "new" ? promptPalette(doc, canvas.from?.id ?? null, canvas.attached, canvas.page) : null;
  const base = seeded !== null && startsFromPalette(begun, seeded) ? paletteCode(seeded.data.colors) : begun;
  const next = await drawnSource(board, base, input);
  if ("problem" in next) { return refuse(`Nothing was drawn: ${next.problem}`); }
  if (input.dry_run === true) { return dryRun(board, canvas, base, next.source, input.assets); }
  if (input.ops !== undefined) {
    const broken = await breaks(board, base, next.source);
    if (broken.length > 0) { return refuse(`Nothing was drawn: the ops would break ${ART_FILE}. ${broken.join("; ")}. Check them with dry_run.`); }
  }
  const gone = missing(store.getSnapshot().doc, [canvas.kind === "in place" ? canvas.node.id : canvas.from?.id].filter((id) => id !== undefined));
  if (gone) { return gone; }

  const id = drawOn(store, canvas);
  const node = store.getSnapshot().doc.nodes[id];
  const drawn = named(canvas.kind === "in place" && canvas.title !== undefined && node.kind === "art" ? { ...node, data: { ...node.data, title: canvas.title } } : node);
  const done = canvas.kind === "in place" ? `Changed ${drawn} in place.` : `Drew ${drawn}${canvas.from ? ` from ${named(canvas.from)}` : ""}${onPageText(store.getSnapshot().doc, canvas.page)}.`;
  const written = await writeArt(board, id, next.source, done, input.assets, canvas.kind === "in place" ? { expected: base, title: canvas.title } : undefined);
  return written.kind === "written" ? { content: written.content } : changedMeanwhile("Nothing was drawn", named(node));
}

function wouldBuild(build: EngineBuild): Array<string> {
  if (build.status === "failed") { return [`${ART_FILE} would not load: ${build.error.message}`]; }
  const errors = failing(build).map((f) => `error: ${f.message}`);
  return [`${ART_FILE} would build: ${plural(build.assets.length, "asset")}, ${plural(errors.length, "error")}.`, ...errors];
}

async function dryRun(board: Board, canvas: Canvas, base: string, source: string, assets: ReadonlyArray<string> | undefined): Promise<SteerResult> {
  const where = canvas.kind === "in place" ? `change ${named(canvas.node)} in place` : `draw a new node${canvas.from ? ` from ${named(canvas.from)}` : ""}`;
  const [after, before] = await Promise.all([board.client.build(source), base === "" ? null : board.client.build(base)]);
  const head = [`Nothing was drawn: this is a dry run. The draw would ${where}.`, `rev ${revOf(source)}`, ...wouldBuild(after)];
  if (after.status !== "loaded") { return answer(...head); }
  if (before?.status !== "loaded") {
    const main = mainAsset(after.assets);
    const shown = await showAssets(board.client, source, assets ?? (main ? [main.name] : []), AT_A_GLANCE);
    return { content: [text([...head, ...shown.notes]), ...shown.blocks] };
  }
  const found = await differences(board, { source: base, names: before.assets.map((a) => a.name) }, { source, names: after.assets.map((a) => a.name) }, {}, {});
  const header = { compared: found.compared, differ: found.differ, ...(found.onlyA.length > 0 && { gone: found.onlyA }), ...(found.onlyB.length > 0 && { new: found.onlyB }) };
  const notes = found.unshown > 0 ? [`${found.unshown} more assets would change than the image shows.`] : [];
  return { content: [text([...head, JSON.stringify(header), ...found.lines, ...notes]), ...(found.image ? imageBlocks(found.image) : [])] };
}

function versionLine({ source, by, at: when }: ArtVersion, current: boolean): string {
  const lines = source === "" ? 0 : source.split("\n").length;
  return JSON.stringify({ rev: revOf(source), ...(current && { current }), by, at: when === null ? null : new Date(when).toISOString(), lines, chars: source.length });
}

async function history(board: Board, { node: id, restore, assets }: SteerInput<"history">): Promise<SteerResult> {
  const { store, runs } = board;
  const { doc } = store.getSnapshot();
  const refused = missing(doc, [id]);
  if (refused) { return refused; }
  const node = doc.nodes[id];
  if (node.kind !== "art") { return refuse(`${named(node)} is a ${node.kind}, which keeps no versions. Give an art node.${forSound(node)}`); }
  const { source, versions, wrote } = node.data;
  if (restore === undefined) {
    const now = { source, by: wrote?.by ?? null, at: wrote?.at ?? null };
    return answer(JSON.stringify({ node: id, versions: versions.length, keeps: MAX_VERSIONS }), versionLine(now, true), ...versions.toReversed().map((v) => versionLine(v, false)));
  }
  if (working(runs.getSnapshot(), id)) { return refuse(`Nothing was restored: ${named(node)} is still working. Call look with wait_seconds to wait for it.`); }
  if (revOf(source) === restore) { return refuse(`Nothing was restored: ${restore} is the art ${named(node)} has now.`); }
  const version = versions.find((v) => revOf(v.source) === restore);
  if (version === undefined) { return refuse(`Nothing was restored: ${named(node)} has no version ${restore}. Call history without restore for the revs it has.`); }
  const inPlace = node.data.turn.length === 0;
  const target = inPlace ? id : store.branch(id, node.data.title, 1)[0];
  const done = inPlace ? `Restored ${named(node)} to ${restore} in place.` : `Drew ${named(store.getSnapshot().doc.nodes[target])} from ${named(node)} with its art at ${restore}. A prompt made ${named(node)}, so it was not changed.`;
  const written = await writeArt(board, target, version.source, done, assets, inPlace ? { expected: source } : undefined);
  return written.kind === "written" ? { content: written.content } : changedMeanwhile("Nothing was restored", named(node));
}

const at = (frame: number | undefined) => (frame === undefined ? null : { frame });

interface Side { node: NodeId; rev: Rev; source: string; names: Array<string> }

const assets = (build: { assets: ReadonlyArray<{ name: string }> }) => build.assets.map((asset) => asset.name);

async function sideOf(board: Board, node: ArtNode, rev: Rev | undefined): Promise<Side | string> {
  if (rev === undefined || rev === revOf(node.data.source)) {
    return withBuild(board, node.id, async (studio, build) => {
      const source = studio.builtSource();
      if (source === null || build?.status !== "loaded") { return `${named(node)} has no art to compare. ${buildLines(build).join(" ") || `${ART_FILE} has not built.`}`; }
      return { node: node.id, rev: revOf(studio.host.getSource()), source, names: assets(build) };
    });
  }
  const version = node.data.versions.find((v) => revOf(v.source) === rev);
  if (version === undefined) { return `${named(node)} has no version ${rev}. Call history for the revs it has.`; }
  const build = await board.client.build(version.source);
  if (build.status !== "loaded") { return `${named(node)} at ${rev} did not load: ${build.error.message}`; }
  return { node: node.id, rev, source: version.source, names: assets(build) };
}

function inBoth(side: Pick<Side, "names">, other: Pick<Side, "names">): Array<string> {
  const has = new Set(other.names);
  return side.names.filter((name) => has.has(name));
}

function onlyIn(side: Pick<Side, "names">, other: Pick<Side, "names">): Array<string> {
  const has = new Set(other.names);
  return side.names.filter((name) => !has.has(name));
}

async function compareArt(board: Board, { a, b: given, region }: SteerInput<"compare">): Promise<SteerAnswer> {
  if (a.asset === undefined && given.asset !== undefined) { return refuse("Name A's asset too, or leave B's out to compare every asset both nodes have."); }
  const b = { node: given.node ?? a.node, asset: given.asset ?? a.asset, frame: given.frame ?? a.frame, rev: given.rev };
  if (b.node === a.node && b.asset === a.asset && b.frame === a.frame && b.rev === a.rev) { return refuse("A and B are the same art. Give B another node, asset, frame or rev."); }
  const { doc } = board.store.getSnapshot();
  const refused = missing(doc, [a.node, b.node]);
  if (refused) { return refused; }
  const art = (id: NodeId): ArtNode | string => {
    const node = doc.nodes[id];
    if (node.kind !== "art") { return `${named(node)} is a ${node.kind}, which has no art. Compare art nodes.${forSound(node)}`; }
    return working(board.runs.getSnapshot(), id) ? `${named(node)} is still working. Call look with wait_seconds to wait for it.` : node;
  };
  const nodeA = art(a.node), nodeB = art(b.node);
  if (typeof nodeA === "string") { return refuse(nodeA); }
  if (typeof nodeB === "string") { return refuse(nodeB); }
  const [inA, inB] = await Promise.all([sideOf(board, nodeA, a.rev), sideOf(board, nodeB, b.rev)]);
  if (typeof inA === "string") { return refuse(inA); }
  if (typeof inB === "string") { return refuse(inB); }
  const found = await differences(board, inA, inB, a, b, region);
  const { compared, differ, same, onlyA, onlyB } = found;
  const header = {
    a: { node: inA.node, rev: inA.rev }, b: { node: inB.node, rev: inB.rev }, compared, differ,
    ...(same.length > 0 && { same }), ...(onlyA.length > 0 && { onlyA }), ...(onlyB.length > 0 && { onlyB }),
  };
  const notes = [
    ...(compared === 0 ? ["The two nodes have no asset of the same name. Name A's asset and B's."] : []),
    ...(found.unshown > 0 ? [`${found.unshown} more pairs differ than the image shows. Name an asset to see one.`] : []),
  ];
  return { content: [text([JSON.stringify(header), ...found.lines, ...notes]), ...(found.image ? imageBlocks(found.image) : [])] };
}

interface Looking { asset?: string; frame?: number }

async function differences(board: Board, inA: Pick<Side, "source" | "names">, inB: Pick<Side, "source" | "names">, a: Looking, b: Looking, region?: Rect) {
  const names: Array<[string, string]> = a.asset !== undefined && b.asset !== undefined ? [[a.asset, b.asset]] : inBoth(inA, inB).map((n) => [n, n]);
  const onlyA = a.asset === undefined ? onlyIn(inA, inB) : [];
  const onlyB = a.asset === undefined ? onlyIn(inB, inA) : [];
  const label = (side: "A" | "B", name: string) => (names.length === 1 ? side : `${side} ${name}`);
  const { pairs, image } = await board.client.compare(names.map(([na, nb]) => ({
    a: { source: inA.source, name: na, label: label("A", na), ...at(a.frame) },
    b: { source: inB.source, name: nb, label: label("B", nb), ...at(b.frame) },
  })), region);
  const same = names.flatMap(([na, nb], i) => { const p = pairs[i]; return "error" in p || p.changed > 0 ? [] : [na === nb ? na : `${na}/${nb}`]; });
  const differ = pairs.filter((p) => !("error" in p) && p.changed > 0).length;
  const shown = pairs.filter((p) => !("error" in p) && p.shown).length;
  const lines = pairs.flatMap((p, i) => {
    const [na, nb] = names[i];
    if ("error" in p) { return [JSON.stringify({ a: { asset: na }, b: { asset: nb }, error: p.error })]; }
    if (p.changed === 0) { return []; }
    const { a: da, b: db, ...rest } = p;
    return [JSON.stringify({ a: { asset: na, ...at(a.frame), ...da }, b: { asset: nb, ...at(b.frame), ...db }, ...rest })];
  });
  return { compared: names.length, differ, same, onlyA, onlyB, lines, image, unshown: image === null ? 0 : differ - shown };
}

async function paletteOf(board: Board, node: BoardNode): Promise<ValidateAgainst | string> {
  if (node.kind === "style") {
    const colors = hexesIn(node.data.text);
    return colors.length > 0 ? { colors, what: `the colors of ${named(node)}` } : `${named(node)} names no hex colors to check against. Give a style whose text lists its colors as #rrggbb, or an art node.`;
  }
  if (node.kind === "palette") {
    return node.data.colors.length > 0 ? { colors: node.data.colors.map((c) => c.hex), what: `the colors of ${named(node)}` } : `${named(node)} has no colors to check against.`;
  }
  const source = await withBuild(board, node.id, async (studio) => studio.builtSource());
  return source === null ? `${named(node)} has not built, so it has no palette to check against.` : { source, what: `the palettes of ${named(node)}` };
}

async function validateArt(board: Board, { nodes, assets, palette, checks = [...CHECKS] }: SteerInput<"validate">): Promise<SteerAnswer> {
  const { doc } = board.store.getSnapshot();
  const refused = missing(doc, palette === undefined ? nodes : [...nodes, palette]);
  if (refused) { return refused; }
  const against = palette === undefined ? undefined : await paletteOf(board, doc.nodes[palette]);
  if (typeof against === "string") { return refuse(against); }
  const problems: Array<string> = [];
  const each = await Promise.all([...new Set(nodes)].map(async (id) => {
    const node = doc.nodes[id];
    if (node.kind !== "art") { problems.push(JSON.stringify({ node: id, error: `A ${node.kind} has no art to check.${forSound(node)}` })); return []; }
    if (working(board.runs.getSnapshot(), id)) { problems.push(JSON.stringify({ node: id, error: "Still working. Call look with wait_seconds to wait for it." })); return []; }
    return withBuild(board, id, async (studio, build) => {
      const source = studio.builtSource();
      if (source === null || build?.status !== "loaded") { problems.push(JSON.stringify({ node: id, error: buildLines(build).join(" ") || `${ART_FILE} has not built.` })); return []; }
      const built = new Set(build.assets.map((a) => a.name));
      const names = assets === undefined ? [...built].filter((name) => !name.startsWith("_")) : assets.filter((name) => built.has(name));
      return names.map((asset) => ({ node: id, asset, source }));
    });
  }));
  const parts = each.flat();
  const unknown = (assets ?? []).filter((name) => !parts.some((p) => p.asset === name));
  problems.push(...unknown.map((asset) => JSON.stringify({ asset, error: "None of the nodes named has this asset." })));
  const { findings, errors } = await board.client.validate(parts.map(({ source, asset }) => ({ source, name: asset })), checks, against);
  problems.push(...errors.map(({ part, error }) => JSON.stringify({ node: parts[part].node, asset: parts[part].asset, error })));
  const lines = findings.map(({ parts: of, check, ...finding }) => {
    const where = of.map((i) => ({ node: parts[i].node, asset: parts[i].asset }));
    return JSON.stringify(where.length === 1 ? { check, ...where[0], ...finding } : { check, assets: where, ...finding });
  });
  const header = { checked: parts.length - errors.length, findings: findings.length, checks, palette: against?.what ?? "each file's own palettes" };
  return { content: [text([JSON.stringify(header), ...lines, ...problems])] };
}

async function exportNode(board: Board, input: SteerInput<"export">): Promise<SteerAnswer> {
  const { doc } = board.store.getSnapshot();
  const refused = missing(doc, [input.node]);
  if (refused) { return refused; }
  const node = doc.nodes[input.node];
  if (node.kind !== "art" && node.kind !== "sound") { return refuse(`Nothing was exported: ${named(node)} is a ${node.kind}, which has no files. Export an art or sound node.`); }
  if (working(board.runs.getSnapshot(), node.id)) { return refuse(`Nothing was exported: ${named(node)} is still working. Call look with wait_seconds to wait for it, then export it.`); }
  if (node.kind === "sound") {
    if (input.assets !== undefined) { return refuse(`Nothing was exported: ${named(node)} is a sound, one WAV with no assets. Leave assets out, and give name to choose the file's name.`); }
    const { take } = node.data;
    if (take === null) { return refuse(`Nothing was exported: ${named(node)} holds no sound yet. write_sound or a prompt from it fills it.`); }
    const file = `${input.name ?? soundSlotName(node.data.title)}.wav`;
    return { content: [text([`sound ${file} ${soundLength(take.facts.seconds)}`])], files: [{ path: file, bytes: take.wav }] };
  }
  if (input.name !== undefined) { return refuse(`Nothing was exported: name is for a sound's WAV. Art files are named after their assets; to name them otherwise, put the asset in a slot with fill_slot.`); }
  return withBuild(board, node.id, async (studio, build): Promise<SteerAnswer> => {
    if (build?.status !== "loaded") { return refuse(`Nothing was exported: ${buildLines(build).join(" ") || `${ART_FILE} has not built.`}`); }
    const out = await studio.exportFiles(input.assets);
    return {
      content: [text([...out.lines, ...out.errors.map((e) => `error: ${e.message}`)])],
      files: out.files,
    };
  });
}

const asHex = (given: string) => hexSchema.parse(`#${given.replace(/^#/, "").toLowerCase()}`);

function notArt(doc: BoardDoc, ids: ReadonlyArray<NodeId>): Array<BoardNode> {
  return [...new Set(ids)].flatMap((id) => (doc.nodes[id].kind === "art" ? [] : [doc.nodes[id]]));
}

async function writePalette(board: Board, { id, page, title, colors, from_art: fromArt = [] }: SteerInput<"write_palette">): Promise<SteerResult> {
  const { store } = board;
  const { doc } = store.getSnapshot();
  if (id !== undefined && page !== undefined) { return refuse("page places a new palette. To put this palette on another page, use move_to_page."); }
  const refused = missing(doc, [...(id === undefined ? [] : [id]), ...fromArt]) ?? missingPage(doc, page);
  if (refused) { return refused; }
  const target = id === undefined ? null : doc.nodes[id];
  if (target !== null && target.kind !== "palette") { return refuse(`${named(target)} is not a palette. Give the id of a palette, or leave id out to make one.`); }
  const others = notArt(doc, fromArt);
  if (others.length > 0) { return refuse(`Nothing was written: from_art takes art nodes, and ${others.map(named).join(", ")} ${others.length === 1 ? "is" : "are"} not.`); }
  const was = target?.data.colors ?? NO_COLORS;
  const listed = colors === undefined ? was : rewritten(was, colors.map((c) => (typeof c === "string" ? { hex: asHex(c) } : { hex: asHex(c.hex), name: c.name })));
  const arts = [...new Set(fromArt)];
  const counts = await board.colorCounts.of(arts);
  const unread = arts.filter((_, i) => counts[i] === null);
  const { colors: next, left } = withColors(listed, mostUsed(counts.filter((c) => c !== null)));
  const retitled = title === undefined ? {} : { title };
  let made = target?.id;
  if (made === undefined) { made = store.addPalette({ page, ...retitled, colors: next }); } else { store.dispatch({ type: "palette/patch", id: made, patch: { ...retitled, colors: next } }); }
  await store.flush();
  const after = store.getSnapshot().doc;
  const node = after.nodes[made];
  if (node?.kind !== "palette") { return refuse(`Laken could not do this: palette ${made} is gone.`); }
  const linked = target === null ? [] : linkedArt(after, made).flatMap((art) => checkLine(after, art) ?? []);
  return answer(
    `${target === null ? "Made" : "Changed"} ${named(node)}${target === null ? onPageText(after, node.page) : ""}: ${node.data.colors.length === 0 ? "no colors yet" : plural(node.data.colors.length, "color")}.`,
    ...(left > 0 ? [`${plural(left, "color")} from the art did not fit: a palette holds ${MAX_PALETTE_COLORS}.`] : []),
    ...unread.map((art) => `${named(after.nodes[art])} was not read: its ${ART_FILE} does not load.`),
    ...(linked.length > 0 ? ["Art linked to it keeps its colors. How it checks now:", ...linked] : []),
    ...(node.data.colors.length > 0 ? [paletteCode(node.data.colors)] : []),
  );
}

async function linkPalette(board: Board, { nodes, palette }: SteerInput<"link_palette">): Promise<SteerResult> {
  const { store } = board;
  const { doc } = store.getSnapshot();
  const refused = missing(doc, palette === null ? nodes : [...nodes, palette]);
  if (refused) { return refused; }
  const others = notArt(doc, nodes);
  if (others.length > 0) { return refuse(`Nothing was linked: only art nodes link to a palette, and ${others.map(named).join(", ")} ${others.length === 1 ? "is" : "are"} not art.`); }
  const target = palette === null ? null : doc.nodes[palette];
  if (target !== null && target.kind !== "palette") { return refuse(`Nothing was linked: ${named(target)} is not a palette. Give a palette, or null to unlink.`); }
  const arts = [...new Set(nodes)];
  const away = target === null ? [] : arts.filter((art) => doc.nodes[art].page !== target.page);
  if (target !== null && away.length > 0) {
    return refuse(`Nothing was linked: ${named(target)} is on ${pageNamed(doc, target.page)}, and a palette links only art of its own page. ${away.join(", ")} ${away.length === 1 ? "is" : "are"} not. Move them with move_to_page, or copy the palette there with duplicate and move_to_page.`);
  }
  if (target === null) {
    const had = arts.filter((art) => linkedPalette(doc, art) !== null);
    store.linkPalette(arts, null);
    await store.flush();
    return answer(had.length === 0 ? "None of them was linked to a palette, so nothing changed." : `Unlinked ${plural(had.length, "node")} from their palette: ${had.join(", ")}.`);
  }
  store.linkPalette(arts, target.id);
  await counted(board, arts, LINK_COUNT_SECONDS);
  await store.flush();
  const after = store.getSnapshot().doc;
  return answer(...arts.flatMap((art) => {
    const node = after.nodes[art];
    const line = node?.kind === "art" ? checkLine(after, node) : null;
    return line === null ? [`Node ${art} is no longer on the board.`] : [line];
  }));
}

const distinct = (names: ReadonlyArray<SlotName>) => names.filter((name, i) => names.findIndex((other) => sameSlotName(other, name)) === i);

async function addSlots(store: BoardStore, { names, kind = "art" }: SteerInput<"add_slots">): Promise<SteerResult> {
  const { doc } = store.getSnapshot();
  const asked = distinct(names);
  const there = asked.flatMap((name) => findSlot(doc, name, kind)?.name ?? []);
  const added = asked.filter((name) => !findSlot(doc, name, kind));
  store.changeSlots(added.map((name) => ({ type: "slot/add", name, kind })));
  await store.flush();
  return answer([
    ...(added.length ? [`Added ${plural(added.length, `${kind} slot`)}: ${added.join(", ")}.`] : []),
    ...(there.length ? [`Already in Assets as ${kind} slots: ${there.join(", ")}.`] : []),
  ].join(" "));
}

/** Why `node` cannot fill a slot, as the refusal's sentence, or null. */
const noFiles = (node: BoardNode) => `${named(node)} is a ${node.kind}, which has no files. Fill the slot from an art or sound node.`;

function cannotFill(board: Board, node: BoardNode): string | null {
  if (node.kind !== "art" && node.kind !== "sound") { return noFiles(node); }
  if (working(board.runs.getSnapshot(), node.id)) { return `${named(node)} is still working. Call look with wait_seconds to wait for it, then fill the slot.`; }
  if (node.kind === "sound" && node.data.take === null) { return `${named(node)} holds no sound yet. write_sound or a prompt from it fills it first.`; }
  return null;
}

async function fillSlot(board: Board, input: SteerInput<"fill_slot">): Promise<SteerResult> {
  const { store } = board;
  const { doc } = store.getSnapshot();
  const refused = missing(doc, [input.node]);
  if (refused) { return refused; }
  const node = doc.nodes[input.node];
  if (node.kind !== "art" && node.kind !== "sound") { return refuse(`Nothing was filled: ${noFiles(node)}`); }
  const why = cannotFill(board, node);
  if (why !== null) { return refuse(`Nothing was filled: ${why}`); }
  if (node.kind === "sound" && input.asset !== undefined) { return refuse(`Nothing was filled: ${named(node)} is a sound, one WAV with no assets. Leave asset out.`); }
  const slot = fillTarget(doc, input.name, node.kind);
  const name = slot?.name ?? input.name;
  const label = slotLabel(doc, { name, kind: node.kind });
  const asset = node.kind === "art" ? (input.asset ?? name) : undefined;
  const fill: SlotFill = node.kind === "art" ? { kind: "art", node: node.id, asset: asset ?? name, kept: null } : { kind: "sound", node: node.id, kept: null };
  const same = slot?.fill?.node === node.id && (slot.fill.kind === "sound" || slot.fill.asset === asset);
  const held = slot?.fill && !same ? slot.fill : null;
  if (held && input.replace !== true) {
    const after = held.kept ? "the copy it keeps goes, though the user can undo that" : "that node stays on the board";
    return refuse(`Nothing was filled: ${label} holds ${fillText(doc, held, name)}. To put ${fillText(doc, fill, name)} there instead, call again with replace: true; ${after}.`);
  }
  if (node.kind === "art") {
    const names = await withBuild(board, node.id, async (_, build) => (build?.status === "loaded" ? exportedNames(build) : null));
    if (names === null) { return refuse(`Nothing was filled: ${named(node)} has not built. Call look on it for its errors.`); }
    if (asset !== undefined && !names.includes(asset)) {
      return refuse(`Nothing was filled: ${named(node)} has no asset or sheet ${asset}. Its art has ${names.length > 0 ? names.join(", ") : "none"}; give one of them as asset.`);
    }
  }
  const now = store.getSnapshot().doc.nodes[node.id];
  const late = now === undefined ? `${named(node)} was removed meanwhile.` : cannotFill(board, now);
  if (late !== null) { return refuse(`Nothing was filled: ${late}`); }
  store.dispatch({ type: "slot/fill", name, node: node.id, ...(asset !== undefined && { asset }) });
  await store.flush();
  const after = store.getSnapshot().doc;
  return answer(`${slotLabel(after, { name, kind: node.kind })} ${same ? "already holds" : "holds"} ${fillText(doc, fill, name)}${held ? `, in place of ${fillText(doc, held, name)}` : ""}.`);
}

async function clearSlots(store: BoardStore, { names, kind, remove = false }: SteerInput<"clear_slots">): Promise<SteerResult> {
  const { doc } = store.getSnapshot();
  const ofKind = (name: SlotName) => slotsNamed(doc, name).filter((slot) => kind === undefined || slot.kind === kind);
  const unknown = distinct(names).filter((name) => ofKind(name).length === 0);
  const what = kind === undefined ? "slot" : `${kind} slot`;
  const one = kind === "art" ? "an art slot" : `a ${what}`;
  if (unknown.length > 0) { return refuse(`Nothing was changed: ${unknown.join(", ")} ${unknown.length === 1 ? `is not ${one}` : `are not ${what}s`} in Assets. Call read_slots for the slots there are.`); }
  const slots = distinct(names).flatMap(ofKind);
  const labels = slots.map((slot) => slotLabel(doc, slot));
  store.changeSlots(slots.map(({ name, kind: of }) => ({ type: remove ? "slot/remove" : "slot/clear", name, kind: of })));
  await store.flush();
  return answer(`${remove ? "Removed" : "Emptied"} ${plural(slots.length, "slot")}: ${labels.join(", ")}. The nodes behind them stay on the board.`);
}

async function exportSlots(board: Board, { names }: SteerInput<"export_slots">): Promise<SteerAnswer> {
  const { doc } = board.store.getSnapshot();
  if (doc.slots.length === 0) { return refuse("Nothing was exported: the Assets panel has no slots yet. Make them with add_slots or fill_slot."); }
  const runs = board.runs.getSnapshot();
  const out = await slotFiles(board.client, doc, (id) => working(runs, id), names?.map((name) => ({ name })));
  const skipped = out.skipped.map(({ slot, why }) => `${slot} ${why}`);
  if (out.files.length === 0) { return refuse(`Nothing was exported: ${skipped.join("; ")}.`); }
  return {
    content: [text([...out.lines, ...(skipped.length ? [`Skipped: ${skipped.join("; ")}.`] : [])])],
    files: out.files,
  };
}

/** A sound a prompt made keeps what its conversation said: write_sound writes a new sound from it, as draw does with prompted art. */
const prompted = (node: SoundNode) => node.data.turn.length > 0;

async function writeSound(board: Board, { id, page, title, definition }: SteerInput<"write_sound">): Promise<SteerResult> {
  const { store, runs } = board;
  const { doc } = store.getSnapshot();
  if (id !== undefined && page !== undefined) { return refuse("page places a new sound. To put this sound on another page, use move_to_page."); }
  const refused = missing(doc, id === undefined ? [] : [id]) ?? missingPage(doc, page);
  if (refused) { return refused; }
  const given = id === undefined ? null : doc.nodes[id];
  if (given !== null && given.kind !== "sound") {
    return refuse(`Nothing was written: ${named(given)} is not a sound. Give the id of a sound node, or leave id out to make a new one.`);
  }
  const target = given?.kind === "sound" ? given : null;
  const busy = (node: SoundNode) => working(runs.getSnapshot(), node.id) ? refuse(`Nothing was written: ${named(node)} is still working, and write_sound never changes a sound a prompt made. Call look with wait_seconds to wait for it, then write_sound with its id makes a new sound from it.`) : null;
  const waiting = target === null ? null : busy(target);
  if (waiting) { return waiting; }
  const heard = await board.sounds.take(definition);
  if (!heard.ok) {
    const { problems } = heard;
    return refuse([`Nothing was written: ${problems.length === 1 ? "one problem" : `${problems.length} problems`}. Fix ${problems.length === 1 ? "it" : "each one"} and call write_sound again.`, ...problems.map((problem) => `- ${problem}`)].join("\n"));
  }
  const found = target === null ? null : store.getSnapshot().doc.nodes[target.id];
  const now = found?.kind === "sound" ? found : null;
  if (target !== null && now === null) { return refuse(`Nothing was written: ${named(target)} was removed while its sound rendered.`); }
  if (now) {
    const late = busy(now);
    if (late) { return late; }
  }
  const from = now && prompted(now) ? now : null;
  const into = from === null ? id : store.branch(from.id, title ?? from.data.title, 1, [], undefined, "sound")[0];
  const made = store.writeSound({ id: into, page, title: from === null ? title : undefined, take: heard.take });
  await store.flush();
  const after = store.getSnapshot().doc;
  const node = after.nodes[made];
  const done = target === null ? `Made ${named(node)}${onPageText(after, node.page)}` : from === null ? `Changed ${named(node)}` : `Made ${named(node)} from ${named(from)}, which a prompt made and stays as it was`;
  return answer(`${done}: ${factsLine(heard.take.facts)}`);
}

async function run(desk: Desk, call: SteerCall): Promise<SteerAnswer> {
  const board = await desk.board();
  const { store, runs } = board;
  const { doc } = store.getSnapshot();
  switch (call.tool) {
    case "read_board": {
      const refused = (call.input.branch === undefined ? null : missing(doc, [call.input.branch])) ?? missingPage(doc, call.input.page);
      return refused ?? answer(await boardRead(desk, board, call.input));
    }

    case "open_project": {
      const { id } = call.input;
      if (!desk.projects()?.list.some((p) => p.id === id)) {
        return refuse(`Project ${id} is not one of the user's projects. Call read_board for the projects there are.`);
      }
      await desk.open(id);
      return answer(await boardRead(desk, await desk.board(), { detail: "compact" }));
    }

    case "prompt": {
      const { from, text: prompt, attached = [], kind, model = DEFAULT_MODEL, effort, variations, page: given, wait_seconds } = call.input;
      const refused = missing(doc, from === null ? [] : [from]) ?? missingPage(doc, given);
      if (refused) { return refused; }
      const off = offPage(doc, from, given);
      if (off !== null) { return refuse(`The prompt was not sent: ${off}.`); }
      const page = promptPage(store.getSnapshot(), from, given);
      const plan = planPrompt(doc, from, { kind, attached }, isBlankSound);
      if ("problem" in plan) { return refuse(`The prompt was not sent: ${plan.problem}.`); }
      const problem = attachedProblem(doc, from, attached, page, plan.made);
      if (problem !== null) { return refuse(`The prompt was not sent: ${problem}.`); }
      const { label } = MODELS[model];
      const runsAt = effort === undefined ? undefined : effortFor((await desk.catalog())[model], effort);
      const made = runs.prompt(from, { text: prompt, attached, kind, model, effort: runsAt, variations, page });
      await settled(runs, made, wait_seconds);
      await store.flush();
      const origin = from === null ? "" : ` from ${named(doc.nodes[from])}`;
      const lacking = effortLines(label, effort, runsAt);
      return { content: [text([`Made ${plural(made.length, "node")}${origin}${onPageText(doc, page)} with ${label}: ${made.join(", ")}.`, ...lacking]), ...(await reports(board, made, AT_A_GLANCE))] };
    }

    case "retry": {
      const { node: id, text: guidance, model: chosen, effort: wanted, wait_seconds } = call.input;
      const refused = missing(doc, [id]);
      if (refused) { return refused; }
      const node = doc.nodes[id];
      if (!talks(node)) { return refuse(`${named(node)} was not retried: only art and sound nodes run.`); }
      const can = retryable(artStatus(node.data, runs.getSnapshot().get(id)?.state), node.kind);
      if (!can.ok) { return refuse(`${named(node)} was not retried: ${can.reason}.`); }
      const model = chosen ?? promptModel(node.data.turn);
      const effort = wanted ?? promptEffort(node.data.turn);
      const { label } = MODELS[model];
      const runsAt = effort === undefined ? undefined : effortFor((await desk.catalog())[model], effort);
      runs.retry(id, { text: guidance, model, effort: runsAt });
      await settled(runs, [id], wait_seconds);
      await store.flush();
      const lacking = effortLines(label, effort, runsAt);
      return { content: [text([`Retried ${named(node)} with ${label}.`, ...lacking]), ...(await reports(board, [id], AT_A_GLANCE))] };
    }

    case "look": {
      const { nodes, wait_seconds, assets, as = "image", frames, layout = "auto", region, rulers = true, onion = false, source = false } = call.input;
      const refused = missing(doc, nodes);
      if (refused) { return refused; }
      await settled(runs, nodes, wait_seconds);
      return { content: await reports(board, nodes, { assets, as, view: { frames, layout, region, rulers, onion }, source }) };
    }

    case "write_style": {
      const { id, title, text: look, page } = call.input;
      const patch = { ...(title !== undefined && { title }), ...(look !== undefined && { text: look }) };
      if (id === undefined) {
        if (look === undefined) { return refuse("A new style needs its text. Give text, or the id of a style to change."); }
        const refused = missingPage(doc, page);
        if (refused) { return refused; }
        const made = store.addStyle(page);
        store.dispatch({ type: "style/patch", id: made, patch });
        await store.flush();
        const after = store.getSnapshot().doc;
        return answer(`Made ${named(after.nodes[made])}${onPageText(after, after.nodes[made].page)}.`);
      }
      if (page !== undefined) { return refuse("page places a new style. To put this style on another page, use move_to_page."); }
      const refused = missing(doc, [id]);
      if (refused) { return refused; }
      if (doc.nodes[id].kind !== "style") { return refuse(`${named(doc.nodes[id])} is not a style. Give the id of a style, or leave id out to make one.`); }
      store.dispatch({ type: "style/patch", id, patch });
      await store.flush();
      return answer(`Changed ${named(store.getSnapshot().doc.nodes[id])}.`);
    }

    case "write_palette":
      return writePalette(board, call.input);

    case "link_palette":
      return linkPalette(board, call.input);

    case "duplicate": {
      const { nodes } = call.input;
      const refused = missing(doc, nodes);
      if (refused) { return refused; }
      const originals = [...new Set(nodes)];
      const copies = store.duplicate(originals);
      await store.flush();
      return answer(`Made ${plural(copies.length, "copy", "copies")}: ${copies.map((copy, i) => `${copy} of ${originals[i]}`).join(", ")}.`);
    }

    case "remove": {
      const { nodes } = call.input;
      const refused = missing(doc, nodes);
      if (refused) { return refused; }
      const gone = [...new Set(nodes)];
      store.remove(gone);
      await store.flush();
      return answer(`Removed ${plural(gone.length, "node")}: ${gone.map((id) => named(doc.nodes[id])).join(", ")}.`);
    }

    case "show": {
      const { nodes, open = false } = call.input;
      const refused = missing(doc, nodes);
      if (refused) { return refused; }
      if (open) {
        const node = doc.nodes[nodes[0]];
        if (nodes.length > 1 || !opens(node.kind)) { return refuse("open takes a single art node or sound. Leave open out to select styles, palettes or several nodes."); }
        store.focus(node.id);
        return answer(`Opened ${named(node)} for the user.`);
      }
      const shown = store.show(nodes);
      const left = [...new Set(nodes).difference(new Set(shown))];
      return answer(
        `Showed the user ${shown.map((id) => named(doc.nodes[id])).join(", ")}${onPageText(doc, doc.nodes[shown[0]].page)}.`,
        ...(left.length > 0 ? [`Left out ${left.join(", ")}: ${left.length === 1 ? "it is" : "they are"} on another page, and the board shows one page at a time.`] : []),
      );
    }

    case "add_page": {
      const made = store.addPage(call.input.title);
      await store.flush();
      return answer(`Added ${pageNamed(store.getSnapshot().doc, made)} and opened it.`);
    }

    case "move_to_page": {
      const { nodes, page } = call.input;
      const refused = missing(doc, nodes) ?? missingPage(doc, page);
      if (refused) { return refused; }
      const { moved } = store.moveToPage(nodes, page);
      const cut = doc.edges.length - store.getSnapshot().doc.edges.length;
      await store.flush();
      const there = [...new Set(nodes).difference(new Set(moved))];
      return answer(
        ...(moved.length > 0 ? [`Moved ${plural(moved.length, "node")} to ${pageNamed(doc, page)}: ${moved.join(", ")}. Cut ${plural(cut, "link")}.`] : []),
        ...(there.length > 0 ? [`${there.join(", ")} ${there.length === 1 ? "is" : "are"} on ${pageNamed(doc, page)} already.`] : []),
      );
    }

    case "draw":
      return draw(board, call.input);

    case "history":
      return history(board, call.input);

    case "compare":
      return compareArt(board, call.input);

    case "validate":
      return validateArt(board, call.input);

    case "export":
      return exportNode(board, call.input);

    case "read_slots":
      return answer(slotsOutline(doc, runs.getSnapshot()));

    case "add_slots":
      return addSlots(store, call.input);

    case "fill_slot":
      return fillSlot(board, call.input);

    case "clear_slots":
      return clearSlots(store, call.input);

    case "export_slots":
      return exportSlots(board, call.input);

    case "write_sound":
      return writeSound(board, call.input);

    case "sound_guide":
      return answer(SOUND_GUIDE);

    default:
      return call satisfies never;
  }
}

/** Runs `call` on the open project's board. Never throws: a call the board refuses is an error result that says why. */
export async function steer(desk: Desk, call: SteerCall): Promise<SteerAnswer> {
  try {
    return await run(desk, call);
  } catch (error) {
    return refuse(`Laken could not do this: ${error instanceof Error ? error.message : String(error)}.`);
  }
}
