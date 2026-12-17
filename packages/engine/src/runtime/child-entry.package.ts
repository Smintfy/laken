import { join } from "node:path";
import type { ChildEntry } from "./child-entry.ts";

// The `laken` package compiles the child beside the host, with acorn and fflate inlined, so the child reads its own file and nothing else.
const CHILD = join(import.meta.dirname, "child.js");

export function childEntry(): ChildEntry {
  return { file: CHILD, reads: [CHILD] };
}
