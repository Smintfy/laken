import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import type { Root, RootContent, Table } from "mdast";
import { toString } from "mdast-util-to-string";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { GUIDE_TOOL, STEER_TOOL_NAMES } from "@laken/editor/steer/contract";
import { OPTIONS, PORT_VARIABLE } from "laken/args";
import { FILE_NAMES } from "laken/env";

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
