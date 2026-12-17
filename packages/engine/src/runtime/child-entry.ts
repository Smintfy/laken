import { realpathSync } from "node:fs";
import { dirname, join } from "node:path";

/** The engine child's code, and the paths it may read: nothing else. */
export interface ChildEntry {
  file: string;
  reads: Array<string>;
}

const SOURCE = dirname(import.meta.dirname);
const PACKAGE = dirname(SOURCE);

// The packages the engine imports. pnpm links each from the engine's node_modules into the
// workspace's store: the child resolves it through the link and loads it from the store.
const IMPORTED = ["acorn", "fflate"];

function packageFolders(name: string): Array<string> {
  const linked = join(PACKAGE, "node_modules", name);
  return [...new Set([linked, realpathSync(linked)])];
}

/**
 * The child as source, which reads the engine's source and the packages it imports. The `laken`
 * package compiles the host with child-entry.package.ts in this module's place, so which child runs is fixed when Laken is built.
 */
export function childEntry(): ChildEntry {
  return { file: join(SOURCE, "runtime/child.ts"), reads: [SOURCE, ...IMPORTED.flatMap((name) => packageFolders(name))] };
}
