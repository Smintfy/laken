// Runs an outside agent's calls on the board in this tab, through the same methods the board's UI
// calls, so the board follows the agent as it follows the user. What agent/execute.ts is for
// Laken's own Claude.
import { ART_FILE } from "../agent/config.ts";
import { asciiDump, numbered, previewAssets } from "../agent/execute.ts";
import type { StudioHost } from "../agent/execute.ts";
import { buildReport } from "../agent/report.ts";
import { previewCaption } from "../agent/tools.ts";
import { attachedProblem } from "../board/attach.ts";
import type { Board } from "../board/board.ts";
import type { ArtNode, BoardDoc, NodeId } from "../board/doc.ts";
import { dependents } from "../board/graph.ts";
import type { Runs } from "../board/runs.ts";
import type { BuildState } from "../engine/runtime/protocol.ts";
import { mainAsset } from "../studio/selection.ts";
import type { SteerCall, SteerInput, SteerResult } from "./contract.ts";
import { artHeader, artStatus, named, outline, plural, styleLine } from "./outline.ts";

type Content = SteerResult["content"];
/** What look shows of each art node. prompt shows its new nodes' main assets as images, without the source. */
type Want = Pick<SteerInput<"look">, "assets" | "region" | "frame" | "as"> & { source: boolean };

const text = (lines: ReadonlyArray<string>) => ({ type: "text" as const, text: lines.join("\n") });
const answer = (...lines: Array<string>): SteerResult => ({ content: [text(lines)] });
const refuse = (reason: string): SteerResult => ({ content: [text([reason])], isError: true });

/** Refuses a call that names nodes the board does not have. */
function missing(doc: BoardDoc, ids: ReadonlyArray<NodeId>): SteerResult | null {
  const gone = [...new Set(ids)].filter((id) => doc.nodes[id] === undefined);
  if (gone.length === 0) { return null; }
  return refuse(`${gone.length === 1 ? "Node" : "Nodes"} ${gone.join(", ")} ${gone.length === 1 ? "is" : "are"} not on the board. Call read_board for the nodes it has.`);
}

/** Resolves once none of `ids` has Claude working on it, or after `seconds`. */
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

/** Runs `look` on the node's studio once it has built, with a lease held only for that long. */
async function withBuild<T>(board: Board, id: NodeId, look: (host: StudioHost, build: BuildState | null) => Promise<T>): Promise<T> {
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
    return await look(studio.host, studio.getSnapshot().build);
  } finally {
    lease.release();
  }
}

/** Every asset the build made, and every error in it. */
function buildLines(build: BuildState | null): Array<string> {
  if (build === null) { return []; }
  if (build.status === "failed") { return [`${ART_FILE} did not load: ${build.error.message}`]; }
  const assets = build.assets.map((a) => `${a.kind} ${a.name}${a.result.ok ? ` ${a.result.w}x${a.result.h}${a.result.frames > 0 ? `, ${a.result.frames} frames` : ""}` : ""}`);
  const errors = [...build.assets, ...build.sheets].flatMap((a) => (a.result.ok ? [] : [`error: ${a.result.error.message}`]));
  return [`Assets: ${assets.length > 0 ? assets.join("; ") : "none"}.`, ...errors];
}

/** One art node for the agent to review: where it stands, Claude's answer, its build, and its previews. */
async function artReport(board: Board, node: ArtNode, want: Want): Promise<Content> {
  const status = artStatus(node, board.runs.getSnapshot().get(node.id));
  if (status.kind === "working") { return [text([artHeader(node, status), "Still working. Call look with wait_seconds to wait for it."])]; }
  return withBuild(board, node.id, async (host, build) => {
    // A node never built before has just built here, after the node was read.
    const header = artHeader(node, status, build ? buildReport(build, ART_FILE) : node.data.built);
    const main = build?.status === "loaded" ? mainAsset(build.assets) : undefined;
    const names = want.assets ?? (main ? [main.name] : []);
    const shown = names.length === 0 ? { blocks: [], notes: [] } : want.as === "text" ? await dumps(host, names, want) : await images(host, names, want);
    return [
      text([header, ...(status.kind === "done" ? [`Claude: ${status.reply}`] : []), ...buildLines(build), ...shown.notes]),
      ...shown.blocks,
      ...(want.source ? [text([`${ART_FILE}:`, numbered(host.getSource(), ART_FILE)])] : []),
    ];
  });
}

type Shown = { blocks: Content; notes: Array<string> };

async function images(host: StudioHost, names: ReadonlyArray<string>, { region, frame }: Want): Promise<Shown> {
  const { previews, notes } = await previewAssets(host, names, { rulers: true, region, frame });
  const blocks = previews.flatMap((p) => [text([`${previewCaption(p)}, rulers in art pixels`]), { type: "image" as const, mimeType: "image/png" as const, data: p.png }]);
  return { blocks, notes };
}

/** Each asset as palette keys, one after another: the engine answers one call at a time. */
async function dumps(host: StudioHost, names: ReadonlyArray<string>, { region, frame }: Want): Promise<Shown> {
  const shown: Shown = { blocks: [], notes: [] };
  for (const name of names) {
    const dump = await asciiDump(host, name, { region, frame });
    if (dump.ok) { shown.blocks.push(text([`${name}, as palette keys:`, dump.text])); } else { shown.notes.push(`Could not print '${name}': ${dump.error}`); }
  }
  return shown;
}

async function reports(board: Board, ids: ReadonlyArray<NodeId>, want: Want): Promise<Content> {
  const each = await Promise.all([...new Set(ids)].map(async (id): Promise<Content> => {
    const node = board.store.getSnapshot().doc.nodes[id];
    if (!node) { return [text([`Node ${id} is no longer on the board.`])]; }
    return node.kind === "style" ? [text([styleLine(node)])] : artReport(board, node, want);
  }));
  return each.flat();
}

async function run(board: Board, call: SteerCall): Promise<SteerResult> {
  const { store, runs } = board;
  const { doc } = store.getSnapshot();
  switch (call.tool) {
    case "read_board":
      return answer(outline(store.getSnapshot(), runs.getSnapshot()));

    case "prompt": {
      const { from, text: prompt, attached = [], effort, variations, wait_seconds } = call.input;
      const refused = missing(doc, from === null ? [] : [from]);
      if (refused) { return refused; }
      const problem = attachedProblem(doc, from, attached);
      if (problem !== null) { return refuse(`The prompt was not sent: ${problem}.`); }
      const made = runs.prompt(from, { text: prompt, attached, effort, variations });
      await settled(runs, made, wait_seconds);
      await store.flush();
      const origin = from === null ? "" : ` from ${named(doc.nodes[from])}`;
      return { content: [text([`Made ${plural(made.length, "node")}${origin}: ${made.join(", ")}.`]), ...(await reports(board, made, { source: false }))] };
    }

    case "look": {
      const { nodes, wait_seconds, source = false, ...show } = call.input;
      const refused = missing(doc, nodes);
      if (refused) { return refused; }
      await settled(runs, nodes, wait_seconds);
      return { content: await reports(board, nodes, { ...show, source }) };
    }

    case "write_style": {
      const { id, title, text: look } = call.input;
      const patch = { ...(title !== undefined && { title }), ...(look !== undefined && { text: look }) };
      if (id === undefined) {
        if (look === undefined) { return refuse("A new style needs its text. Give text, or the id of a style to change."); }
        const made = store.addStyle();
        store.dispatch({ type: "style/patch", id: made, patch });
        await store.flush();
        return answer(`Made ${named(store.getSnapshot().doc.nodes[made])}.`);
      }
      const refused = missing(doc, [id]);
      if (refused) { return refused; }
      if (doc.nodes[id].kind !== "style") { return refuse(`${named(doc.nodes[id])} is not a style. Give the id of a style, or leave id out to make one.`); }
      store.dispatch({ type: "style/patch", id, patch });
      await store.flush();
      return answer(`Changed ${named(store.getSnapshot().doc.nodes[id])}.`);
    }

    case "duplicate": {
      const { nodes } = call.input;
      const refused = missing(doc, nodes);
      if (refused) { return refused; }
      const copies = store.duplicate(nodes);
      await store.flush();
      return answer(`Made ${plural(copies.length, "copy", "copies")}: ${copies.map((copy, i) => `${copy} of ${nodes[i]}`).join(", ")}.`);
    }

    case "remove": {
      const { nodes } = call.input;
      const refused = missing(doc, nodes);
      if (refused) { return refused; }
      const gone = [...new Set([...nodes, ...dependents(doc, nodes)])];
      store.remove(nodes);
      await store.flush();
      return answer(`Removed ${plural(gone.length, "node")}: ${gone.map((id) => named(doc.nodes[id])).join(", ")}.`);
    }

    case "show": {
      const { nodes, open = false } = call.input;
      const refused = missing(doc, nodes);
      if (refused) { return refused; }
      if (open) {
        const node = doc.nodes[nodes[0]];
        if (nodes.length > 1 || node.kind !== "art") { return refuse("open takes a single art node. Leave open out to select styles or several nodes."); }
        store.focus(node.id);
        return answer(`Opened ${named(node)} for the user.`);
      }
      store.show(nodes);
      return answer(`Showed the user ${[...new Set(nodes)].map((id) => named(doc.nodes[id])).join(", ")}.`);
    }

    default:
      return call satisfies never;
  }
}

/** Runs `call` on the board. Never throws: a call the board refuses is an error result that says why. */
export async function steer(board: Board, call: SteerCall): Promise<SteerResult> {
  try {
    return await run(board, call);
  } catch (error) {
    return refuse(`Laken could not do this: ${error instanceof Error ? error.message : String(error)}.`);
  }
}
