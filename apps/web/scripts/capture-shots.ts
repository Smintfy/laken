// Takes the app screenshots that the docs show, from the packaged editor in an empty game folder. A
// local stand-in answers for Anthropic with the art file in shots/chest.art.txt, so a retake spends
// no credits. It needs Google Chrome. apps/web/README.md has the command.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Server, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import type { Browser, Page } from "playwright-core";

const REPO = path.join(import.meta.dirname, "../../..");
const LAKEN = path.join(REPO, "packages/laken/out/laken/bin/laken.cjs");
const OUT = path.join(import.meta.dirname, "../public/shots");

/** The prompt that getting-started.md tells the reader to type, and the art file a model wrote for it. */
const PROMPT = "A treasure chest with a gold lock, 16x16, that opens in four frames";
const CHEST = readFileSync(path.join(import.meta.dirname, "shots/chest.art.txt"), "utf8");
/** A sound definition that Claude Opus 5.5 wrote, as JSON text, which sound-effects.md shows through write_sound. */
const sound = (name: "coin" | "jump" | "laser") => readFileSync(path.join(import.meta.dirname, `shots/${name}.sound.json`), "utf8");

/**
 * The docs' article column in CSS pixels. Each picture is this wide and saved at twice the size, so
 * the page shows it at the app's own size. At any other scale the pixel type blurs.
 */
const COLUMN = 680;
const MARGIN = 20;
const BOARD_WINDOW = { width: 1280, height: 720 };
const STUDIO_HEIGHT = 600;
/** The lower part of the studio's stage: the art, the composer and the playback bar. */
const STUDIO_SHOWN = 490;
/** The time on the node in the Painting picture. The picture's alt text names it. */
const PAINTING_AT = "0:11";
/** The chest's last frame, with the lid up. */
const LAST_FRAME = "3/3";
/** Where the coin sound's card is moved to on the board, below its toolbar and above the composer. */
const SOUND_TOP = 80;

const id = (name: string) => `[data-testid="${name}"]`;

type Clip = { x: number; y: number; width: number; height: number };

async function box(page: Page, selector: string): Promise<Clip> {
  const found = await page.locator(selector).first().boundingBox();
  if (found === null) { throw new Error(`${selector} is not on the page`); }
  return found;
}

function write(name: string, png: Buffer, clip: Clip): void {
  const file = path.join(OUT, `${name}@2x.png`);
  writeFileSync(file, png);
  process.stdout.write(`${path.relative(REPO, file)}  ${clip.width}×${clip.height}\n`);
}

async function save(page: Page, name: string, clip: Clip): Promise<void> {
  write(name, await page.screenshot({ clip }), clip);
}

async function open(browser: Browser, url: string, viewport: { width: number; height: number }): Promise<Page> {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2, colorScheme: "light" });
  // The page keeps a stream open to the server, so the network never goes idle.
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page.evaluate(() => document.fonts.ready);
  return page;
}

/** The column of the board that the composer sits in the middle of. */
async function boardColumn(page: Page, top: number, bottom: number): Promise<Clip> {
  const dock = await box(page, id("prompt-dock"));
  return { x: Math.round(dock.x + dock.width / 2 - COLUMN / 2), y: Math.round(top), width: COLUMN, height: Math.round(bottom - top) };
}

async function nodeClip(page: Page): Promise<Clip> {
  const [toolbar, node] = await Promise.all([box(page, id("node-open")), box(page, id("art-node"))]);
  return boardColumn(page, toolbar.y - MARGIN, node.y + node.height + MARGIN);
}

type Reply = { tool: string; input: unknown } | { text: string };

/** One answer in the shape of Anthropic's streamed Messages API. */
function answer(response: ServerResponse, reply: Reply): void {
  const send = (type: string, fields: object = {}) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...fields })}\n\n`);
  const [block, delta, stop] = "tool" in reply
    ? [{ type: "tool_use", id: "toolu_shots", name: reply.tool, input: {} }, { type: "input_json_delta", partial_json: JSON.stringify(reply.input) }, "tool_use"]
    : [{ type: "text", text: "" }, { type: "text_delta", text: reply.text }, "end_turn"];
  response.writeHead(200, { "content-type": "text/event-stream" });
  send("message_start", { message: { id: "msg_shots", type: "message", role: "assistant", model: "stand-in", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } } });
  send("content_block_start", { index: 0, content_block: block });
  send("content_block_delta", { index: 0, delta });
  send("content_block_stop", { index: 0 });
  send("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 0 } });
  send("message_stop");
  response.end();
}

async function listening(server: Server): Promise<number> {
  await new Promise<void>((done) => { server.listen(0, "127.0.0.1", done); });
  const address = server.address();
  if (address === null || typeof address === "string") { throw new Error("the server has no port"); }
  return address.port;
}

async function freePort(): Promise<number> {
  const server = createServer();
  const port = await listening(server);
  await new Promise((done) => { server.close(done); });
  return port;
}

/** Calls one of Laken's MCP tools, as an agent does, and gives back the first node id its answer names. */
async function mcp(editor: string, name: string, args: string): Promise<string> {
  const response = await fetch(`${editor}/api/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":${JSON.stringify(name)},"arguments":${args}}}`,
  });
  const text = await response.text();
  if (!response.ok || !text.includes('"result"') || /"isError":\s*true/.test(text)) { throw new Error(`${name}: ${text}`); }
  return /[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}/.exec(text)?.[0] ?? "";
}

/** Waits until nothing on the page moves: every finite animation and transition has ended. */
async function settled(page: Page): Promise<void> {
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished)));
}

// The pictures show the editor as it is now, so the package is built again first.
if (spawnSync("pnpm", ["package"], { cwd: REPO, stdio: "inherit" }).status !== 0) { throw new Error("pnpm package failed"); }

// The stand-in holds its first answer, so the node stays on Painting until its picture is taken.
const painted = Promise.withResolvers<void>();
let asks = 0;
const upstream = createServer((request, response) => {
  if (request.method !== "POST" || request.url !== "/v1/messages") {
    response.writeHead(404).end();
    return;
  }
  request.resume();
  if (asks++ > 0) {
    answer(response, { text: "The chest opens in four frames." });
    return;
  }
  void painted.promise.then(() => answer(response, { tool: "write_art", input: { source: CHEST } }));
});
const upstreamPort = await listening(upstream);

const game = mkdtempSync(path.join(tmpdir(), "laken-shots-"));
const port = await freePort();
const editor = `http://127.0.0.1:${port}`;
// A LAKEN_DATA_DIR from the shell would open the projects of the person who runs this.
const unset = Object.fromEntries(Object.keys(process.env).filter((name) => name.startsWith("LAKEN_")).map((name) => [name, undefined]));
const laken = spawn(process.execPath, [LAKEN, "-p", String(port)], {
  cwd: game,
  env: { ...process.env, ...unset, ANTHROPIC_API_KEY: "not-a-key", ANTHROPIC_BASE_URL: `http://127.0.0.1:${upstreamPort}/v1` },
  stdio: ["ignore", "ignore", "inherit"],
});
const ended = new Promise<void>((done) => { laken.once("exit", () => done()); });

async function served(): Promise<void> {
  for (let tries = 0; tries < 100; tries++) {
    if (laken.exitCode !== null) { throw new Error(`laken ended with ${laken.exitCode} before it served`); }
    const up = await fetch(editor).then((response) => response.ok, () => false);
    if (up) { return; }
    await new Promise((done) => { setTimeout(done, 200); });
  }
  throw new Error(`laken did not serve ${editor}`);
}

let browser: Browser | undefined;
try {
  browser = await chromium.launch({ channel: "chrome" });
  await served();
  const board = await open(browser, editor, BOARD_WINDOW);
  await board.locator(id("composer")).click();
  await board.keyboard.type(PROMPT);
  const icon = await box(board, `${id("board-empty")} [data-slot="empty-icon"]`);
  await save(board, "first-node-prompt", await boardColumn(board, icon.y - MARGIN, BOARD_WINDOW.height));

  await board.keyboard.press("Enter");
  await board.locator(id("node-elapsed")).filter({ hasText: PAINTING_AT }).waitFor();
  await save(board, "first-node-painting", await nodeClip(board));
  painted.resolve();

  await board.locator(id("node-status")).filter({ hasText: "asset" }).waitFor();
  await board.waitForFunction((selector) => {
    const preview = document.querySelector<HTMLImageElement>(selector);
    return preview !== null && preview.complete && preview.naturalWidth > 0;
  }, id("node-preview"));
  await save(board, "first-node-done", await nodeClip(board));

  // The stage is the window less the asset panel, which keeps its share of a window that changes
  // size. A new window, sized so the stage is one column wide, gives the panel its first width.
  await board.locator(id("art-node")).dblclick();
  const panel = BOARD_WINDOW.width - (await box(board, id("stage-canvas"))).width;
  await board.close();
  const page = await open(browser, editor, { width: Math.round(COLUMN + panel), height: STUDIO_HEIGHT });
  await page.locator(id("art-node")).dblclick();
  await page.locator(id("transport")).waitFor();
  const stage = await box(page, id("stage-canvas"));
  if (Math.round(stage.width) !== COLUMN) { throw new Error(`the studio's stage is ${stage.width}px wide, not ${COLUMN}px`); }
  const studio = { x: stage.x, y: STUDIO_HEIGHT - STUDIO_SHOWN, width: COLUMN, height: STUDIO_SHOWN };
  const counter = page.locator(id("frame-counter"));
  // The studio plays the frames, so a picture counts only if the last frame was up before and after it.
  for (let tries = 1; ; tries++) {
    await counter.filter({ hasText: LAST_FRAME }).waitFor();
    const png = await page.screenshot({ clip: studio });
    if ((await counter.textContent()) === LAST_FRAME) {
      write("first-node-open", png, studio);
      break;
    }
    if (tries === 40) { throw new Error(`the studio never held frame ${LAST_FRAME} for a picture`); }
  }
  await page.close();

  const sounds = await open(browser, editor, BOARD_WINDOW);
  await sounds.locator(id("composer")).waitFor();
  const coin = await mcp(editor, "write_sound", `{"title":"coin","definition":${sound("coin")}}`);
  const jump = await mcp(editor, "write_sound", `{"title":"jump","definition":${sound("jump")}}`);
  const laser = await mcp(editor, "write_sound", `{"title":"laser","definition":${sound("laser")}}`);
  const coinNode = `.react-flow__node[data-id="${coin}"]`;
  await sounds.locator(coinNode).waitFor();
  const tools = await box(sounds, id("tool-column"));
  const middle = (tools.x + tools.width + BOARD_WINDOW.width) / 2;
  await sounds.mouse.move(middle, BOARD_WINDOW.height / 2);
  for (let tries = 1; ; tries++) {
    const placed = await box(sounds, coinNode);
    const dx = Math.round(placed.x + placed.width / 2 - middle);
    const dy = Math.round(placed.y - SOUND_TOP);
    if (Math.abs(dx) < 2 && Math.abs(dy) < 2) { break; }
    if (tries === 10) { throw new Error(`the coin sound is ${dx}, ${dy} px from where its pictures want it`); }
    await sounds.mouse.wheel(dx, dy);
    await sounds.waitForFunction(([selector, x, y]) => {
      const moved = document.querySelector(selector)?.getBoundingClientRect();
      return moved !== undefined && (moved.x !== x || moved.y !== y);
    }, [coinNode, placed.x, placed.y] as const);
    await settled(sounds);
  }
  await sounds.locator(`${coinNode} ${id("sound-wave")}`).click();
  await sounds.locator(id("node-add-assets")).waitFor();
  await settled(sounds);
  const toolbar = await box(sounds, id("node-add-assets"));
  const card = await box(sounds, coinNode);
  const dock = await box(sounds, id("prompt-dock"));
  if (card.y + card.height + MARGIN > dock.y) { throw new Error("the composer covers the coin sound"); }
  const around = (top: number, bottom: number): Clip => ({ x: Math.round(card.x + card.width / 2 - COLUMN / 2), y: Math.round(top), width: COLUMN, height: Math.round(bottom - top) });
  await save(sounds, "sound-node", around(toolbar.y - MARGIN, card.y + card.height + MARGIN));

  await sounds.locator(id("node-add-assets")).click();
  await sounds.locator(id("add-asset-item")).waitFor();
  await settled(sounds);
  const item = await box(sounds, id("add-asset-item"));
  await save(sounds, "sound-add-to-assets", around(toolbar.y - MARGIN, item.y + item.height + 2 * MARGIN));
  await sounds.locator(id("add-asset-item")).click();

  await sounds.keyboard.press("Escape");
  const chest = await sounds.locator(".react-flow__node").filter({ has: sounds.locator(id("art-node")) }).getAttribute("data-id");
  await mcp(editor, "fill_slot", JSON.stringify({ name: "chest", node: chest }));
  await mcp(editor, "fill_slot", JSON.stringify({ name: "jump", node: jump }));
  await mcp(editor, "fill_slot", JSON.stringify({ name: "laser", node: laser }));
  await sounds.keyboard.press("Escape");
  await sounds.locator(id("sidebar-tab-assets")).click();
  await sounds.locator(`${id("slot-row")}[data-slot="laser"] ${id("slot-wave")}`).waitFor();
  await sounds.mouse.click(BOARD_WINDOW.width - 40, BOARD_WINDOW.height / 2);
  await settled(sounds);
  const sidebar = await box(sounds, `aside${id("sidebar")}`);
  const rows = await sounds.locator(id("slot-row")).all();
  const last = await rows.at(-1)?.boundingBox();
  const assets = await box(sounds, id("assets-panel"));
  if (last === null || last === undefined) { throw new Error("the Assets panel has no rows"); }
  const width = Math.min(COLUMN, Math.round(sidebar.width));
  await save(sounds, "sound-assets", { x: Math.round(sidebar.x), y: Math.round(assets.y), width, height: Math.round(last.y + last.height + MARGIN - assets.y) });
} finally {
  await browser?.close();
  laken.kill("SIGTERM");
  await ended;
  upstream.closeAllConnections();
  upstream.close();
  rmSync(game, { recursive: true, force: true });
}
