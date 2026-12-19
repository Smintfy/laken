import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

/** The sound child's code, and the paths it may read: nothing else. */
export interface ChildEntry {
  file: string;
  reads: Array<string>;
}

const manifestSchema = z.looseObject({ dependencies: z.record(z.string(), z.string()).optional() });

function installed(name: string, from: string): string {
  for (let dir = from; ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) { return candidate; }
    if (dir === dirname(dir)) { throw new Error(`${name} is not installed where ${from} can load it`); }
  }
}

/**
 * The folders the child reads to load a package the way Node resolves it from `from`: the path it
 * looks up, and the folder that path links to, as pnpm links packages into its store. With
 * `withDependencies`, the same for every package it depends on, found from its own folder.
 */
export function packageFolders(name: string, from: string, withDependencies = false): Array<string> {
  const folders = new Set<string>();
  const visit = (one: string, base: string) => {
    const linked = installed(one, base);
    const real = realpathSync(linked);
    if (folders.has(real)) { return; }
    folders.add(linked).add(real);
    if (!withDependencies) { return; }
    const { dependencies = {} } = manifestSchema.parse(JSON.parse(readFileSync(join(real, "package.json"), "utf8")));
    for (const dependency of Object.keys(dependencies)) { visit(dependency, real); }
  };
  visit(name, from);
  return [...folders];
}
