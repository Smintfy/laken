import { z } from "zod";
import { CHECKS } from "@laken/engine/core/validate";
import { ART_FILE, EFFORTS, MAX_ATTACHED_NODES, MAX_COLOR_NAME, MAX_PALETTE_COLORS, MAX_PALETTE_TITLE, MAX_PREVIEWS, MAX_SOUND_TITLE, MAX_STYLE_TEXT, MAX_STYLE_TITLE, VARIATIONS } from "../agent/config.ts";
import { DEFAULT_MODEL, MODELS, MODEL_IDS } from "../agent/models.ts";
import { SLOT_KINDS, nodeIdSchema, pageIdSchema, slotNameSchema } from "../board/doc.ts";
import { PROMPT_KINDS } from "../board/prompt-kind.ts";
import { revSchema } from "../board/revision.ts";
import { MAX_VERSIONS } from "../board/versions.ts";
import { projectIdSchema } from "../board/projects.ts";

const MAX_WAIT_SECONDS = 240;
const MAX_DRAW_TITLE = 200;
const MAX_EDITS = 50;
const MAX_SLOTS = 50;
const MAX_LOOK_ASSETS = 16;
const MAX_LOOK_FRAMES = 32;
const MAX_VALIDATE_ASSETS = 64;
const MAX_OPS = 50;
const MAX_PIXELS = 256;
const MAX_PAGE_TITLE = 100;

export const DETAILS = ["compact", "normal", "full"] as const;
export type Detail = (typeof DETAILS)[number];

const node = nodeIdSchema.describe("A node id, as read_board gives it.");
const nodes = (max: number) => z.array(node).min(1).max(max);
const page = pageIdSchema.describe("A page id, as read_board gives it.");
const slotName = slotNameSchema.describe(
  "A slot's name: the name the game loads the asset or sound by, and the name of every file the slot exports. Letters, digits, _, -, . " +
  "and spaces, not starting with a dot, at most 64 characters.",
);
const slotNames = z.array(slotName).min(1).max(MAX_SLOTS);
const slotKind = z.enum(SLOT_KINDS);
const wait = (seconds: number) => z.number().int().min(0).max(MAX_WAIT_SECONDS).default(seconds);
const frame = z.number().int().min(0);
const region = z.tuple([z.number().int(), z.number().int(), z.number().int(), z.number().int()]);
const rev = revSchema.describe("A rev, as read_board, look or history gives it.");
const int = z.number().int();
const point = z.tuple([int, int]);
const color = z.string().min(1).describe('A palette key of the asset, "#rrggbb", or "_" to clear the pixel.');
const area = z.tuple([int, int, int.min(1), int.min(1)]).describe("[x, y, w, h] in the asset's pixels.");
const onAsset = {
  asset: z.string().min(1).describe("The asset to change."),
  frames: z.array(frame).min(1).max(MAX_LOOK_FRAMES).optional().describe("Only these frames of an animated asset, as look numbers them. Every frame when left out."),
};
const pixelEdit = z.discriminatedUnion("op", [
  z.object({ op: z.literal("px"), ...onAsset, pixels: z.array(z.tuple([int, int, color])).min(1).max(MAX_PIXELS).describe("Each pixel to set, as [x, y, color].") }),
  z.object({ op: z.literal("move"), ...onAsset, region: area, by: point.describe("[dx, dy]. The region is left clear, and its opaque pixels cover what is where they land.") }),
  z.object({ op: z.literal("copy"), ...onAsset, region: area, to: point.describe("[x, y] for the copy's top left. Its opaque pixels cover what is there.") }),
  z.object({ op: z.literal("flip"), ...onAsset, region: area, axis: z.enum(["x", "y"]).describe("x mirrors the region left to right, y top to bottom.") }),
  z.object({
    op: z.literal("recolor"),
    from: color.describe("The color to replace: a palette key or #rrggbb."),
    to: color.describe("The color to put in its place."),
    assets: z.array(z.string().min(1)).min(1).max(MAX_VALIDATE_ASSETS).optional().describe(
      "The assets to recolor. Left out, the pal() entries that set from change instead, so every asset drawn in that palette changes: give to as #rrggbb.",
    ),
    frames: onAsset.frames,
    region: area.optional().describe("Only pixels in [x, y, w, h]."),
  }),
]);
const hexIn = z.string().regex(/^#?[0-9a-fA-F]{6}$/).describe('A color as "#rrggbb".');
const paletteColor = z.union([
  hexIn,
  z.object({ hex: hexIn, name: z.string().max(MAX_COLOR_NAME).regex(/^[^\r\n]*$/).optional().describe('What the color is for, such as "outline". Left out, a color the palette has keeps its name.') }),
]);
const modelList = MODEL_IDS.map((id) => `${id} (${MODELS[id].label})`).join(", ");

export const STEER_TOOLS = {
  read_board: {
    description:
      "Read the user's Laken board as JSON lines. The first line: the user's projects and which is open, the open board, its pages " +
      "(each its own canvas, in tab order, with how many nodes it holds, which one the user has open and which ones Laken's model " +
      "is painting on), how many slots its Assets panel has, whether it is saved, what the user has selected or open, how many " +
      "nodes there are and were shown, and a cursor. Then one line per node, each after the node it was made from (parent): its " +
      "id, kind, page (once the board has several), title, component: true for a component, status, links (parent; instanceOf, " +
      "the component it is a new piece of; style; palette; uses), offPalette with a palette (how many colors its file writes that " +
      "the palette lacks, or counting, or unreadable), the slots it fills, the assets it exports and its build errors. A palette's " +
      "line gives how many colors it holds, and with normal detail each one. A sound's line gives its length in seconds and " +
      "clips: true when it clips, or blank: true before it has a sound, the slots it fills, and for a sound a prompt made, its status. Links " +
      "join nodes of one page only. A prompt from a component makes a new piece, not its next version: the piece's art starts as " +
      "a copy of the component's, and the component's conversation does not carry over. Call this first: the other tools take " +
      "these ids, and work on the open project.",
    input: z.object({
      detail: z.enum(DETAILS).default("compact").describe(
        "compact, the default: titles and style text clipped. normal: whole titles and style text. full: also the prompt, the " +
        "model and its last reply, the art's rev and length, its parts, whether Laken's model has read it, and its place on the board.",
      ),
      search: z.string().trim().min(1).optional().describe("Only nodes whose title or one of whose asset names holds this text, case ignored."),
      selected: z.boolean().optional().describe("Only what the user has selected, or the node they have open."),
      branch: node.optional().describe("Only this node and the nodes made from it, at any depth."),
      page: page.optional().describe("Only the nodes on this page."),
      since: z.string().trim().min(1).optional().describe("A cursor from an earlier read: only nodes added or changed since that read, and the ids of nodes removed."),
    }),
    annotations: { readOnlyHint: true },
  },
  open_project: {
    description:
      "Open another of the user's projects, as the project menu does, so the other tools work on its board. A visible Laken tab follows. " +
      "Runs in the project left keep going. Returns the board opened, as read_board does with no options.",
    input: z.object({ id: projectIdSchema.describe("A project id, as read_board gives it.") }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  prompt: {
    description:
      "Send a prompt to Laken's model, as the user does at the composer. It makes 1 to 4 new nodes, art or sounds, and never " +
      "changes an existing one, except that a prompt from a blank sound fills it. A prompt from an art node, a component or a " +
      "palette makes art, and one from a sound makes sounds, each linked to it. For a new piece, from null or a style with " +
      "nothing but a style attached, Laken's model decides from the text whether the user wants a picture or a sound, unless " +
      "kind says which. Each node is its own run, paid from the user's account with the model's provider (Anthropic for " +
      "Claude, OpenRouter for the others). A node still working cannot be prompted from. The call " +
      "waits up to wait_seconds for the model, then names the nodes it made and reports each one as look does. A node still " +
      "working then is reported as working: call look with wait_seconds to keep waiting for it. The new nodes go on the page " +
      "of from, or for a new piece on the page named or the one the user has open, and that page opens. With a palette, from " +
      "or attached, or from art linked to one, the new nodes are linked to that palette.",
    input: z.object({
      from: node.nullable().describe(
        "An art node to build on (its art and conversation carry over), a component to make a new piece from (its art carries over, " +
        "its conversation does not), a sound to build on (its sound and conversation carry over; a blank sound is filled in place), " +
        "a style node to make a new piece in, a palette to draw a new piece with, or null for a new piece.",
      ),
      text: z.string().trim().min(1).describe("What to draw, make or change, in the user's words."),
      attached: z.array(node).max(MAX_ATTACHED_NODES).optional().describe(`Up to ${MAX_ATTACHED_NODES} other nodes of the same page to bring in: art nodes for the model to use, at most one style and at most one palette. A prompt for a sound brings in only a style.`),
      kind: z.enum(PROMPT_KINDS).optional().describe(
        "What the new nodes are: art or sound. Left out, a new piece is what Laken's model makes of the text. A prompt from an " +
        "art node, a component or a palette makes art and one from a sound makes a sound, so a kind that says otherwise is refused.",
      ),
      page: page.optional().describe("The page the new nodes go on. With from, it must be from's page. The page the user has open when left out."),
      model: z.enum(MODEL_IDS).optional().describe(`The model that runs: ${modelList}. ${DEFAULT_MODEL} when left out.`),
      effort: z.enum(EFFORTS).optional().describe(
        "How hard the model thinks. Higher is slower and costs more. Each model offers its own efforts: one it lacks runs at the " +
        "model's default, and the answer says so. The model's default when left out.",
      ),
      variations: z.literal(VARIATIONS).optional().describe("How many nodes to make, each its own run of the prompt. 1 when left out."),
      wait_seconds: wait(120).describe("How long to wait for the new nodes before answering."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  },
  retry: {
    description:
      "Retry an art or sound node whose run did not finish: it failed, was stopped, or was cut off when Laken stopped. It continues the " +
      "same node in place, keeping its art or its sound and its conversation, and the model carries on from where its work stopped. No node " +
      "is made. Only a failed, stopped or interrupted node can be retried: to change art or a sound whose run finished, prompt from it. It " +
      "spends the user's credits as prompt does. The call waits up to wait_seconds for the model, then reports the node as look does.",
    input: z.object({
      node: node.describe("The art or sound node to retry, as read_board gives it."),
      text: z.string().trim().min(1).optional().describe("Guidance for this attempt, such as what to do differently. The prompt that made the node stays."),
      model: z.enum(MODEL_IDS).optional().describe(`The model that carries on: ${modelList}. The model of the run before when left out.`),
      effort: z.enum(EFFORTS).optional().describe("How hard the model thinks, as for prompt. The effort of the run before when left out."),
      wait_seconds: wait(120).describe("How long to wait for the node before answering."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
  },
  look: {
    description:
      "Look at nodes. For an art node: its status and rev, the last reply and the model that gave it, every asset with its kind and " +
      "size, build errors, then its main asset or the assets you name, shown as `as` says. An image is upscaled with a pixel grid, " +
      "a checkerboard where pixels are transparent, and rulers numbering the art pixels; an animated asset shows its frames as " +
      "tiles labelled #n, every frame when they fit and the frames that differ most when they do not. Each image comes after a " +
      `caption saying what it shows. With source, also ${ART_FILE}, or part of it, with line numbers. For a style node: its title and text. For a sound: how its last prompt went when a prompt made it, its length, peak, RMS and whether it clips, then its definition as JSON to change and write again, and no image. For a palette: how many art nodes are linked, and the two statements a file ` +
      "drawn with it starts with, which give each color its key. Art linked to a palette gets one more line: its colors outside it. With " +
      "wait_seconds, it first waits up to that long for nodes still working.",
    input: z.object({
      nodes: nodes(8),
      wait_seconds: wait(0).describe("How long to wait for nodes still working before answering."),
      assets: z.array(z.string().min(1)).min(1).max(MAX_LOOK_ASSETS).optional().describe("Assets to show by name, instead of each node's main asset."),
      as: z.enum(["image", "text", "stats"]).optional().describe(
        "image, the default: an upscaled preview. text: rows of palette keys with x and y rulers, '.' for transparent and '?' for a " +
        "color outside the palette; exact and cheap, but large art needs a region. stats: no picture, one JSON line per asset: size, " +
        "layers, opaque bbox, transparent and partly transparent pixels, each color with its key and count, and for an animated " +
        "asset its durations and each frame's bbox and the pixels changed from the frame before.",
      ),
      frames: z.array(frame).min(1).max(MAX_LOOK_FRAMES).optional().describe("Frames of each animated asset to show, 0-based, instead of the frames chosen for you."),
      layout: z.enum(["strip", "grid", "sheet"]).optional().describe(
        "For images. strip: an image per asset, its frames in a row. grid: frames wrapped in rows, so more fit larger. Left out, " +
        "whichever of the two draws them larger. sheet: one labelled image of every asset of every node named, a row each: a " +
        "contact sheet of directions or variations.",
      ),
      region: region.optional().describe("Only this rectangle of each asset, [x, y, w, h] in art pixels. An image zooms in on it and the rulers keep the asset's own x and y."),
      rulers: z.boolean().optional().describe("Number the art pixels along each image's top and left. True when left out."),
      onion: z.boolean().optional().describe("Show each frame over a faint red ghost of the frame before it, to see what moved."),
      source: z.union([
        z.boolean(),
        z.object({ lines: z.tuple([z.number().int().min(1), z.number().int().min(1)]) }),
        z.object({ assets: z.array(z.string().min(1)).min(1).max(MAX_LOOK_ASSETS) }),
      ]).optional().describe(
        `Also give ${ART_FILE} with line numbers: true for all of it, {lines: [first, last]} for those lines, or {assets: [names]} ` +
        "for the statements that define those assets.",
      ),
    }),
    annotations: { readOnlyHint: true },
  },
  compare: {
    description:
      "Compare art, as built: two nodes, two assets, or two frames. Answers in JSON lines: first both nodes with their rev, how many " +
      "pairs were compared and differ, and assets only one node has; then a line per pair, with each side's size and frame count, " +
      "the pixels that differ and their bbox, each frame that differs, and the colors B adds and drops, with key and count. Then " +
      "one image of the pairs that differ, a row each: A, B, and B faded with every pixel that differs from A in magenta. An " +
      "animated asset is compared frame by frame, and its row shows the frame that differs most. A side with a rev is that " +
      "earlier version of its node's art: give A a rev and leave B out to see what changed since.",
    input: z.object({
      a: z.object({
        node,
        asset: z.string().min(1).optional().describe("Left out, every asset both nodes have."),
        frame: frame.optional().describe("Left out, every frame."),
        rev: rev.optional().describe("A version of the node's art, from history. Its current art when left out."),
      }),
      b: z.object({
        node: node.optional().describe("A's node when left out."),
        asset: z.string().min(1).optional().describe("A's asset when left out."),
        frame: frame.optional().describe("A's frame when left out."),
        rev: rev.optional().describe("A version of the node's art, from history. Its current art when left out."),
      }).default({}).describe("Left out, A's node, asset and frame as they are now."),
      region: region.optional().describe("Only this rectangle, [x, y, w, h] in art pixels. The image zooms in on it."),
    }),
    annotations: { readOnlyHint: true },
  },
  validate: {
    description:
      "Check art without a model. size: directions of one asset (walk_ne, walk_sw...) drawn at different sizes. palette: colors " +
      "outside the palette, and partly transparent pixels. baseline: an animated figure whose lowest pixel (its ground shadow " +
      "left out) leaves the row it stands on, or directions that stand on different rows. loop: a jump from the last frame back " +
      "to the first, or a last frame that repeats the first. jump: the top of a figure (its head) moving apart from the rows under " +
      "it. Answers in JSON lines: what was checked, then a line per finding with its check, node and asset, the frames, a pixel " +
      "(at) or box to look at, and a message.",
    input: z.object({
      nodes: nodes(8),
      assets: z.array(z.string().min(1)).min(1).max(MAX_VALIDATE_ASSETS).optional().describe("Assets to check by name. Left out, every asset the nodes export."),
      palette: node.optional().describe("Check colors against a palette node, a style (the hex colors its text names) or an art node (its file's palettes). Left out, each file's own palettes."),
      checks: z.array(z.enum(CHECKS)).min(1).optional().describe("The checks to run. Every one when left out."),
    }),
    annotations: { readOnlyHint: true },
  },
  write_style: {
    description:
      "Make a style node, or change one. A style is a look to draw in: a prompt sent from it, or that brings it in, carries its text " +
      "to the model that draws. Without id it makes a new style, which needs text, on the page named or the one the user has open, " +
      "and that page opens. A style works only on its own page: copy it with duplicate and move_to_page to use it on another. " +
      "With id it changes that style's title, text, or both. Returns the style's id.",
    input: z.object({
      id: node.optional().describe("The style to change. Leave it out to make a new style."),
      page: page.optional().describe("For a new style: the page it goes on. The page the user has open when left out."),
      title: z.string().max(MAX_STYLE_TITLE).optional().describe("A short name for the style."),
      text: z.string().max(MAX_STYLE_TEXT).optional().describe("The look, as instructions for the model that draws: size, outline, palette, shading."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  write_palette: {
    description:
      "Make a palette node, or change one. A palette is a list of colors, each with a one-character key and an optional name. " +
      "A prompt or draw from a palette, or that brings it in, starts the new art file with the palette as two statements and " +
      "links the new nodes to it; link_palette links art that exists. Art linked to a palette shows how many of its colors are " +
      "outside it. Changing a palette never changes art, only what that check reports. Without id it makes a new palette on " +
      "the page named or the one the user has open. With id it changes that palette. colors is the whole list in order: a color " +
      "the palette has keeps its key, a new one takes a free key, and one left out is removed. from_art adds the colors those art " +
      `nodes draw, most used first. A palette holds ${MAX_PALETTE_COLORS} colors. Returns the palette's id and its two statements.`,
    input: z.object({
      id: node.optional().describe("The palette to change. Leave it out to make a new palette."),
      page: page.optional().describe("For a new palette: the page it goes on. The page the user has open when left out."),
      title: z.string().trim().min(1).max(MAX_PALETTE_TITLE).optional().describe("A short name for the palette."),
      colors: z.array(paletteColor).max(MAX_PALETTE_COLORS).optional().describe(
        'Every color of the palette, in order: "#rrggbb", or { hex, name }. Left out, the colors it has. A color given twice is kept once.',
      ),
      from_art: nodes(50).optional().describe("Art nodes whose colors to add after the others. Colors that lighting, glow, blending or transparency make are left out."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  link_palette: {
    description:
      "Link art nodes to a palette of their page, or with palette: null unlink them. The art is not changed: the link makes " +
      "Laken check its colors against the palette, and a prompt from the art tells the model the palette. An art node has " +
      "one palette, so a new link takes the place of the one it had. Returns one line per node: the colors its file writes " +
      "that are outside the palette, each with its pixel count, and how many colors lighting, glow, blending or " +
      "transparency made, which are not checked.",
    input: z.object({
      nodes: nodes(50),
      palette: node.nullable().describe("The palette to link them to, as read_board gives it, or null to unlink."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  duplicate: {
    description:
      "Copy nodes, each whole: an art copy keeps its art, its history and the conversation it was built on, so a prompt from it " +
      "carries on; a style or palette copy keeps what it holds, and a sound copy its sound, the same WAV, rendered again never. Copies are linked only among themselves and go near the originals, below them when there is room. " +
      "Returns the copies' ids.",
    input: z.object({ nodes: nodes(50) }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  remove: {
    description: "Delete the nodes named, and only them: a node made from one of them stays, with the conversation it was built on. Returns the nodes removed.",
    input: z.object({ nodes: nodes(50) }),
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
  show: {
    description:
      "Point the user at nodes: open the page of the first one named, select those of them on it and bring them into sight. Nodes " +
      "on other pages are left out, and the answer names them. With open and a single art node, open that node in its studio instead, or with a single sound, open it beside its conversation. A style or palette does not open: show selects it.",
    input: z.object({ nodes: nodes(50), open: z.boolean().optional().describe("Open the one art node or sound named, instead of selecting.") }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  add_page: {
    description:
      "Add a page to the open board, after the others, and open it. A page is its own canvas: a screen, a level or a set of " +
      "characters. prompt, draw, write_style and write_palette put new nodes on it when given its id. Returns the page's id.",
    input: z.object({ title: z.string().trim().min(1).max(MAX_PAGE_TITLE).optional().describe('The tab\'s title. "Page N" when left out.') }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  move_to_page: {
    description:
      "Move nodes to another page, as the user does from the selection's menu. They keep their ids, art, history and slots, and " +
      "their layout, set down clear of the nodes there. Every link between a moved node and one left behind is cut, a style or " +
      "palette link too; a node cut " +
      "from its parent keeps the conversation it was built on. A node on that page already stays where it is. The page the " +
      "user has open stays open. Returns the nodes moved and how many links were cut.",
    input: z.object({ nodes: nodes(50), page: page.describe("The page to move them to, as read_board gives it. add_page makes a new one.") }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  draw: {
    description:
      `Write an art node's ${ART_FILE} yourself, instead of prompting Laken's model to draw it. Use this only when the user has ` +
      "asked you to draw yourself; otherwise use prompt. Read draw_guide first: it documents the pixel-art DSL the file is " +
      "written in. Without node, draw makes a new art node, from an art node whose art it starts with, from a style, from a " +
      "palette, or from nothing. From a palette, or with one attached, the new node is linked to it and its file starts as the " +
      "palette's two statements, which look on the palette gives: keep them first and unchanged, and draw with their keys. With node, it changes that node in place: once you have drawn a node, keep fixing it there instead of drawing " +
      "a new node for each fix. It never changes a node a prompt made: to change one, draw a new node from it. Give source " +
      "for the whole file, edits to change parts of it, or ops to change pixels of its assets. Returns the node, its new rev, " +
      "the build report with every error at its line, and previews of the main asset or of the assets you name. With dry_run, " +
      "nothing is written: it reports how each asset would change, as compare does. A new node goes on the page of from, or " +
      "the page named or the one the user has open, and that page opens.",
    input: z.object({
      node: node.optional().describe("An art node no prompt made, such as one you drew, to change in place. Leave it out to draw a new node."),
      from: node.nullable().optional().describe(
        "For a new node: an art node to start from (its art is copied first; from a component, the node is a new piece of it), a " +
        "style or palette to draw a new piece in, or null for a new piece. Null when left out.",
      ),
      title: z.string().trim().min(1).max(MAX_DRAW_TITLE).optional().describe("What the node shows. A new node needs one. With node, it renames that node."),
      source: z.string().optional().describe(`The complete new ${ART_FILE}.`),
      edits: z.array(z.object({
        old_string: z.string().describe("The exact text to replace."),
        new_string: z.string().describe("The text to put in its place."),
        replace_all: z.boolean().optional().describe("Replace every occurrence instead of requiring exactly one."),
      })).min(1).max(MAX_EDITS).optional().describe(
        `Exact replacements in ${ART_FILE}, applied in order: in the node's file, or for a new node in the file it starts with. ` +
        "Each old_string must occur exactly once, unless its replace_all is set.",
      ),
      attached: z.array(node).max(MAX_ATTACHED_NODES).optional().describe(
        `For a new node: up to ${MAX_ATTACHED_NODES} other nodes of its page it uses, linked to it as a prompt links the nodes it brings in: art nodes, at most one style and at most one palette.`,
      ),
      page: page.optional().describe("For a new node: the page it goes on. With from, it must be from's page. The page the user has open when left out."),
      assets: z.array(z.string().min(1)).max(MAX_PREVIEWS).optional().describe("Assets to preview by name, instead of the main asset."),
      ops: z.array(pixelEdit).min(1).max(MAX_OPS).optional().describe(
        `Pixel edits to the assets of the art draw starts from, in look's pixel coordinates, applied in order. Laken appends them to ${ART_FILE} ` +
        "as retouch() calls, which run on each asset's finished image, on every frame or on those named.",
      ),
      rev: rev.optional().describe(
        "The rev of the art draw starts from, the node's or from's, as you last read it. If that art has changed since, nothing is drawn.",
      ),
      dry_run: z.boolean().optional().describe("Write nothing. Report the rev the art would have, its build, and how each asset would differ from the art draw starts from."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  history: {
    description:
      `The versions of an art node's ${ART_FILE}, newest first, as JSON lines: its art now, then the last ${MAX_VERSIONS} it had, ` +
      "each with its rev, who wrote it (model, agent or user) and when, and its size. Every write by Laken's model or an outside " +
      "agent keeps the art it replaces, and so does each typing session of the user. Compare a rev with the art now, or restore " +
      "it: in place on a node no prompt made, otherwise on a new node drawn from the node, which from a component is a new piece of it.",
    input: z.object({
      node,
      restore: rev.optional().describe("Make this version the node's art again. The art it replaces is kept as a version."),
      assets: z.array(z.string().min(1)).max(MAX_PREVIEWS).optional().describe("With restore: assets to preview by name, instead of the main asset."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  export: {
    description:
      "Write an art or sound node's files into the user's game: into the folder the user set as LAKEN_EXPORT_DIR, or dir inside it. " +
      "Art files are named after their assets and sit side by side: a PNG for each sprite and scene; for each anim a strip of its " +
      "frames as a PNG, with its frame data in .lua (a table the game loads with love.filesystem.load or require) and in .json " +
      "(Aseprite style); each sheet the same way; layer PNGs and normal maps where the art makes them. A sound writes its WAV, " +
      "exactly as Laken stores it, as `<name>.wav`. A file of the same name is replaced. With assets, only those assets and " +
      "sheets. Returns the paths written and any build errors.",
    input: z.object({
      node: node.describe("The art or sound node to export, as read_board gives it."),
      assets: z.array(z.string().min(1)).max(MAX_PREVIEWS).optional().describe("For art: only these assets and sheets, by name, instead of every one the art exports."),
      name: slotNameSchema.optional().describe("For a sound: the WAV's name, without .wav. The sound's title in lower case, with _ for spaces and other characters, when left out."),
      dir: z.string().optional().describe("A folder inside the export folder to write into, such as assets/sprites. It is made when missing."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  read_slots: {
    description:
      "Read the open project's Assets panel: the named slots the user's game loads its art and sounds by, and the folder inside " +
      "LAKEN_EXPORT_DIR they export to. Each slot is an art slot or a sound slot, empty ones too, and one art slot and one " +
      "sound slot may share a name, as coin.png and coin.wav do. One line per slot: its name and kind, as `coin (sound)`, then " +
      "empty; or the asset or sheet of the art node behind it; or the sound node behind it and the WAV it writes, `<slot>.wav`; " +
      "or the same of a deleted node Laken keeps a copy of; and whether that node is still working. A slot follows its node: " +
      "the next export writes what the node holds then.",
    input: z.object({}),
    annotations: { readOnlyHint: true },
  },
  add_slots: {
    description:
      "Add empty slots to the open project's Assets panel, named as the game loads them, for art or sounds still to be made: " +
      "art slots, or sound slots with kind. A name already there for that kind, in any case, stays as it is: names that differ " +
      "only in case would write one file. An art slot and a sound slot may share a name. Returns the slots added and those " +
      "already there.",
    input: z.object({ names: slotNames, kind: slotKind.optional().describe("What the slots are for: art, or sound. Art when left out.") }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  fill_slot: {
    description:
      "Put an asset or sheet of an art node, or a sound node, behind a slot of the Assets panel, as the user's Add to Assets " +
      "does, making the slot when it is missing. The node says the slot's kind: it fills the art or sound slot of that name, " +
      "else an empty slot of that name of the other kind, which then takes the node's kind, else a new slot. Art in a slot " +
      "is never replaced by a sound, nor the reverse: both keep their own slot of one name. The slot follows the node, so " +
      "changes to it reach the game at the next export. The slot's files are named after the slot, even when the asset has " +
      "another name; a sound's is `<slot>.wav`. A sound must hold a sound and not be working. A slot of the node's kind that " +
      "holds something else is refused unless replace is set; the board keeps the node it held.",
    input: z.object({
      name: slotName,
      node: node.describe("The art or sound node, as read_board gives it."),
      asset: z.string().min(1).optional().describe("For art: the asset or sheet of the node's art file, by name. The slot's name when left out. A sound has none."),
      replace: z.boolean().optional().describe("Put this node in place of what the slot holds now."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  clear_slots: {
    description:
      "Empty slots of the Assets panel, or with remove take the slots away. A name means every slot of that name, art and " +
      "sound; kind narrows it to one. An emptied slot keeps its kind. The art and sound nodes behind them stay on the board. " +
      "Returns the slots changed.",
    input: z.object({
      names: slotNames,
      kind: slotKind.optional().describe("Only the art slots, or only the sound slots, of these names."),
      remove: z.boolean().optional().describe("Take the slots away instead of emptying them."),
    }),
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
  export_slots: {
    description:
      "Write the Assets panel's slots into the user's game: into the project's export folder inside the folder the user set as " +
      "LAKEN_EXPORT_DIR (read_slots names it). Each slot's files are named after the slot, as export names them after assets: an " +
      "anim's strip, its .lua and .json frame data, and its tag and frame names all follow the slot; a sheet's frames keep their " +
      "own names. A sound slot writes `<slot>.wav`, the WAV exactly as Laken stores it. A file of the same name is replaced. " +
      "An art slot and a sound slot of one name both export, as different files. Without names, every filled slot; a name " +
      "means every slot of that name. Returns the paths written and each slot skipped, with why.",
    input: z.object({ names: slotNames.optional().describe("Only the slots of these names, instead of every one.") }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  write_sound: {
    description:
      "Write a sound effect yourself, with no model call: a sound is a JSON definition you write, which Laken checks, renders " +
      "once into a WAV (mono, 44100 Hz, 16-bit, at most 5 seconds) and keeps in a sound node, so it sounds the same every time " +
      "it plays. Read sound_guide before your first: it gives every field, range and limit, how long a sound comes out and " +
      "worked examples. Without id it makes a sound node on the page named or the one the user has open, and that page opens. " +
      "With the id of a sound no prompt made, it writes that node in place, in place of the sound it had. With the id of a " +
      "sound a prompt made, it leaves that node as it is and makes a new sound node from it, linked to it, as draw does with " +
      "prompted art. Answers with the " +
      "node and, in one line, what the render measured: its length, peak, RMS and whether it clips. A definition that does not " +
      "fit is refused with each problem as `path: what is wrong`, and a silent render is refused: neither stores anything. A " +
      "render that clips is stored, and the answer says so: lower a gain and write it again. Make a sound for what the game " +
      "plays and art for what it shows: prompt has Laken's model make either.",
    input: z.object({
      id: node.optional().describe("The sound node to write: in place when no prompt made it, else into a new sound node made from it. Leave it out to make a new sound node."),
      page: page.optional().describe("For a new sound: the page it goes on. The page the user has open when left out."),
      title: z.string().max(MAX_SOUND_TITLE).optional().describe("A short name for the sound, such as the game event it plays on. A new sound is named Sound, or after the sound it is made from, when left out."),
      definition: z.record(z.string(), z.unknown()).describe(
        "The sound as sound_guide describes it: one layer ({ source, filter, envelope, gain, delay, lfo, effects }) or several " +
        "({ layers: [...], effects }). Laken checks it when the call runs and reports every problem.",
      ),
    }),
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  sound_guide: {
    description: "The guide to the JSON definitions write_sound renders: every source, filter, envelope field, LFO target and effect with its range, the limits, how long a sound comes out, what the answer's facts mean, headroom, and worked examples.",
    input: z.object({}),
    annotations: { readOnlyHint: true },
  },
} as const satisfies Record<string, { description: string; input: z.ZodObject; annotations: { readOnlyHint: boolean; destructiveHint?: boolean; openWorldHint?: boolean } }>;

export type SteerToolName = keyof typeof STEER_TOOLS;

/** The read-only tool that returns the art DSL's guide. mcp.ts registers it apart from STEER_TOOLS, since it never reaches the board. */
export const GUIDE_TOOL = "draw_guide";
export const STEER_TOOL_NAMES = Object.keys(STEER_TOOLS).filter((name): name is SteerToolName => name in STEER_TOOLS);
export type SteerInput<N extends SteerToolName> = z.output<(typeof STEER_TOOLS)[N]["input"]>;
export type SteerCall = { [N in SteerToolName]: { tool: N; input: SteerInput<N> } }[SteerToolName];

type ToolInputs = { [N in SteerToolName]: { input: (typeof STEER_TOOLS)[N]["input"] } };
const toolInputs: ToolInputs = STEER_TOOLS;
const call = <N extends SteerToolName>(tool: N) => z.object({ tool: z.literal(tool), input: toolInputs[tool].input });

const CALLS: { [N in SteerToolName]: ReturnType<typeof call<N>> } = {
  read_board: call("read_board"),
  open_project: call("open_project"),
  prompt: call("prompt"),
  retry: call("retry"),
  look: call("look"),
  compare: call("compare"),
  validate: call("validate"),
  write_style: call("write_style"),
  write_palette: call("write_palette"),
  link_palette: call("link_palette"),
  duplicate: call("duplicate"),
  remove: call("remove"),
  show: call("show"),
  add_page: call("add_page"),
  move_to_page: call("move_to_page"),
  draw: call("draw"),
  history: call("history"),
  export: call("export"),
  read_slots: call("read_slots"),
  add_slots: call("add_slots"),
  fill_slot: call("fill_slot"),
  clear_slots: call("clear_slots"),
  export_slots: call("export_slots"),
  write_sound: call("write_sound"),
  sound_guide: call("sound_guide"),
};

const toolOf = z.object({ tool: z.enum(STEER_TOOL_NAMES) });

/** A call read off the wire, parsed by its own tool's schema. Throws when it is not one. */
export function parseCall(raw: unknown): SteerCall {
  return CALLS[toolOf.parse(raw).tool].parse(raw);
}

/** What the agent reads: text, and PNG images in base64. The same blocks as an MCP tool result. */
export const steerResultSchema = z.object({
  content: z.array(z.discriminatedUnion("type", [
    z.object({ type: z.literal("text"), text: z.string() }),
    z.object({ type: z.literal("image"), mimeType: z.literal("image/png"), data: z.base64() }),
  ])),
  isError: z.boolean().optional(),
});
export type SteerResult = z.infer<typeof steerResultSchema>;

export type ExportedFile = { path: string; bytes: Uint8Array };

export type SteerAnswer = SteerResult & { files?: ReadonlyArray<ExportedFile> };
