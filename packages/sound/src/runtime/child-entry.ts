import { dirname, join } from "node:path";
import { packageFolders } from "./folders.ts";
import type { ChildEntry } from "./folders.ts";

const SOURCE = dirname(import.meta.dirname);
const PACKAGE = dirname(SOURCE);

/**
 * The child as source: it reads the package's source, zod, @web-kits/audio (one file that imports
 * nothing) and node-web-audio-api with what it imports. The `laken` package compiles the host with
 * child-entry.package.ts in this module's place.
 */
export function childEntry(): ChildEntry {
  return {
    file: join(SOURCE, "runtime/child.ts"),
    reads: [SOURCE, ...packageFolders("zod", PACKAGE), ...packageFolders("@web-kits/audio", PACKAGE), ...packageFolders("node-web-audio-api", PACKAGE, true)],
  };
}
