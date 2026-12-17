import { isAbsolute } from "node:path";
import type { HostEntry } from "./host-entry.ts";

/** The host compiled into the `laken` package. The package's launcher names its file, and sets nothing else here. */
export function hostEntry(): HostEntry {
  const file = process.env.LAKEN_HOST_ENTRY;
  if (file === undefined || !isAbsolute(file)) { throw new Error("LAKEN_HOST_ENTRY does not name Laken's host. Start Laken with the laken command."); }
  return { file, execArgv: [], watch: undefined };
}
