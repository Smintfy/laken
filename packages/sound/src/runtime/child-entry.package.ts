import { join } from "node:path";
import { packageFolders } from "./folders.ts";
import type { ChildEntry } from "./folders.ts";

// The `laken` package compiles the child beside the host with zod and @web-kits/audio inlined; npm installs node-web-audio-api beside the package.
const DIST = import.meta.dirname;
const CHILD = join(DIST, "sound-child.js");

export function childEntry(): ChildEntry {
  return { file: CHILD, reads: [CHILD, ...packageFolders("node-web-audio-api", DIST, true)] };
}
