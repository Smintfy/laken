import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const SRC = new URL("../src/", import.meta.url);
const UI = new URL("../../../packages/ui/src/", import.meta.url);
const IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^"']*?\sfrom\s+)?["']([^"']+)["']/gm;

function fileOf(specifier: string, from: URL): URL | undefined {
  const base = specifier.startsWith("@/") ? new URL(specifier.slice(2), SRC)
    : specifier.startsWith("@laken/ui/") ? new URL(specifier.slice("@laken/ui/".length), UI)
    : specifier.startsWith(".") ? new URL(specifier, from)
    : undefined;
  if (base === undefined) { return undefined; }
  return [".tsx", ".ts"].map((extension) => new URL(base.href + extension)).find((file) => existsSync(file));
}

/** Every Base UI import in the files a page reaches through its imports. The bundler ships a reached file whole, so one such import puts Base UI on the page. */
function baseUiReachedFrom(page: string): Array<string> {
  const hits: Array<string> = [];
  const seen = new Set<string>();
  const queue = [new URL(page, SRC)];
  for (const file of queue) {
    if (seen.has(file.href)) { continue; }
    seen.add(file.href);
    for (const [, specifier] of readFileSync(file, "utf8").matchAll(IMPORT)) {
      if (specifier === undefined) { continue; }
      if (specifier.startsWith("@base-ui/")) { hits.push(`${file.pathname.split("/").at(-1)} imports ${specifier}`); }
      const next = fileOf(specifier, file);
      if (next !== undefined) { queue.push(next); }
    }
  }
  return hits;
}

test("the home page and the layout reach no Base UI, and the docs reach it only through their menu", () => {
  assert.deepEqual(baseUiReachedFrom("app/layout.tsx"), []);
  assert.deepEqual(baseUiReachedFrom("app/page.tsx"), []);
  assert.deepEqual(baseUiReachedFrom("app/docs/page.tsx"), ["dropdown-menu.tsx imports @base-ui/react/menu"]);
});
