import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import type { Image, Root, RootContent, Table } from "mdast";
import { toString } from "mdast-util-to-string";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { GUIDE_TOOL, STEER_TOOL_NAMES } from "@laken/editor/steer/contract";
import { OPTIONS, PACKAGE, PORT_VARIABLE } from "@smintfy/laken/args";
import { FILE_NAMES } from "@smintfy/laken/env";
import { docFilm, docImage, isFilm } from "../src/lib/doc-images.ts";
import { SETUP_COMMAND } from "../src/lib/site.ts";

function read(file: string): Root {
  return unified().use(remarkParse).use(remarkGfm).parse(readFileSync(new URL(`../content/${file}`, import.meta.url), "utf8"));
}

const isTable = (node: RootContent): node is Table => node.type === "table";

/** The code spans in the first column of the first table under the h2 named `heading`. */
function firstColumn(file: string, heading: string): Array<string> {
  const { children } = read(file);
  const start = children.findIndex((node) => node.type === "heading" && node.depth === 2 && toString(node) === heading);
  assert.notEqual(start, -1, `${file} has no "## ${heading}"`);
  const end = children.findIndex((node, index) => index > start && node.type === "heading" && node.depth <= 2);
  const table = children.slice(start, end === -1 ? undefined : end).find(isTable);
  assert.ok(table, `${file} has no table under "## ${heading}"`);
  return table.children.slice(1).flatMap((row) => row.children[0]?.children.flatMap((cell) => (cell.type === "inlineCode" ? [cell.value] : [])) ?? []);
}

const sorted = (names: Iterable<string>): Array<string> => [...names].toSorted();

test("the tool table in connect-an-agent.md lists every MCP tool, and only those", () => {
  assert.deepEqual(sorted(firstColumn("connect-an-agent.md", "What the agent can do")), sorted([...STEER_TOOL_NAMES, GUIDE_TOOL]));
});

test("the variable table in configuration.md lists every variable the launcher reads, and only those", () => {
  assert.deepEqual(sorted(firstColumn("configuration.md", "Environment variables")), sorted([...FILE_NAMES, PORT_VARIABLE]));
});

test("the option table in configuration.md lists every option of the laken command, and only those", () => {
  const options = Object.entries(OPTIONS).flatMap(([name, { short }]) => [`--${name}`, `-${short}`]);
  assert.deepEqual(sorted(firstColumn("configuration.md", "Options")), sorted(options));
});

/** Every npx command the docs show, in a code block or a code span. */
function npxCommands(): Array<{ file: string; command: string }> {
  const files = readdirSync(new URL("../content/", import.meta.url)).filter((name) => name.endsWith(".md"));
  return files.flatMap((file) => {
    const found: Array<{ file: string; command: string }> = [];
    visit(read(file), (node) => {
      if (node.type !== "code" && node.type !== "inlineCode") { return; }
      for (const line of node.value.split("\n")) {
        if (line.trim().startsWith("npx ")) { found.push({ file, command: line.trim() }); }
      }
    });
    return found;
  });
}

test("every npx command in the docs and on the landing page names the package npm has", () => {
  const shown = [...npxCommands(), { file: "the landing page", command: SETUP_COMMAND }];
  assert.ok(shown.length > 1, "the docs show no npx command, so this test checks nothing");
  for (const { file, command } of shown) {
    assert.equal(command.split(" ")[1], PACKAGE, `${file} shows "${command}", which does not run ${PACKAGE}`);
  }
});

/** The article column of a docs page, `max-w-170`. A wider picture is scaled down, which blurs a screenshot of pixel type. */
const COLUMN = 680;

function pictures(): Array<{ file: string; image: Image }> {
  const files = readdirSync(new URL("../content/", import.meta.url)).filter((name) => name.endsWith(".md"));
  return files.flatMap((file) => {
    const found: Array<{ file: string; image: Image }> = [];
    visit(read(file), "image", (image) => { found.push({ file, image }); });
    return found;
  });
}

test("every picture in the docs is a file the site serves, says what it shows, and fits the column at whole pixels", () => {
  const shown = pictures();
  assert.notEqual(shown.length, 0, "the docs show no picture, so this test checks nothing");
  for (const { file, image } of shown) {
    const { src, width, height } = docImage(image.url, file);
    assert.notEqual((image.alt ?? "").trim(), "", `${file} shows ${src} with no alt text`);
    assert.ok(Number.isInteger(width) && Number.isInteger(height), `${src} is ${width}×${height} CSS pixels: an @2x file needs even sides`);
    assert.ok(width <= COLUMN, `${src} is ${width} CSS pixels wide, more than the ${COLUMN} of the column`);
  }
});

test("a picture outside public/ fails, as the site cannot serve it", () => {
  assert.throws(() => docImage("shots/first-node-prompt@2x.png", "getting-started.md"), /getting-started\.md shows shots\/first-node-prompt@2x\.png, which is not under \.\.\/public\//);
});

test("a file that is not a PNG fails, as its size cannot be read", () => {
  assert.throws(() => docImage("../public/art/coin_spin.json", "getting-started.md"), /getting-started\.md shows \.\.\/public\/art\/coin_spin\.json, which is not a PNG/);
});

test("an @2x picture is shown at half its pixels", () => {
  assert.deepEqual(docImage("../public/shots/first-node-prompt@2x.png", "getting-started.md"), { src: "/shots/first-node-prompt@2x.png", width: 680, height: 480 });
});

test("every film in the docs is an MP4 the site serves, shown as one picture that links to it", () => {
  const files = readdirSync(new URL("../content/", import.meta.url)).filter((name) => name.endsWith(".md"));
  const films: Array<string> = [];
  for (const file of files) {
    visit(read(file), "link", (link) => {
      if (!isFilm(link.url)) { return; }
      assert.deepEqual(link.children.map((child) => child.type), ["image"], `${file} links to ${link.url} with something other than one picture`);
      films.push(docFilm(link.url, file));
    });
  }
  assert.deepEqual(films, ["/films/make-a-node.mp4", "/films/change-a-node.mp4", "/films/bring-nodes-together.mp4"]);
});

test("a film that is not an MP4 fails", () => {
  assert.throws(() => docFilm("../public/art/coin_spin.json", "build-a-scene.md"), /build-a-scene\.md plays \.\.\/public\/art\/coin_spin\.json, which is not an MP4/);
});
