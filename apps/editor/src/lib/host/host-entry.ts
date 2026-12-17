import { delimiter, join } from "node:path";

/** The host's code, the flags Node runs it with, and the folders whose changes restart it. */
export interface HostEntry {
  file: string;
  execArgv: Array<string>;
  watch: string | undefined;
}

/**
 * The host as source, in the editor's folder. The `laken` package builds its server with
 * host-entry.package.ts in this module's place (next.config.ts), so which host runs is fixed when Laken is built.
 */
export function hostEntry(): HostEntry {
  const root = process.cwd();
  return {
    file: join(root, "src/host/main.ts"),
    execArgv: ["--experimental-import-text", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON"],
    watch: process.env.NODE_ENV === "development" ? [join(root, "src/lib"), join(root, "src/host"), join(root, "node_modules/@laken/engine/src")].join(delimiter) : undefined,
  };
}
