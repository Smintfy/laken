import { dirname, join } from "node:path";
import type { Plugin } from "esbuild";

const REPO = dirname(dirname(dirname(import.meta.dirname)));
export const ENGINE = join(REPO, "packages/engine");
export const SOUND = join(REPO, "packages/sound");

/** Each child client, and the entry it takes its child from once compiled into the package. */
export const PACKAGED_ENTRIES = new Map([
  [join(ENGINE, "src/runtime/child-client.ts"), join(ENGINE, "src/runtime/child-entry.package.ts")],
  [join(SOUND, "src/runtime/client.ts"), join(SOUND, "src/runtime/child-entry.package.ts")],
]);

/** The package's own modules in the places the child-entry.ts modules take from source. */
export const packaged: Plugin = {
  name: "laken-package-modules",
  setup(on) {
    on.onResolve({ filter: /^\.\/child-entry\.ts$/ }, (args) => {
      const path = PACKAGED_ENTRIES.get(args.importer);
      return path === undefined ? undefined : { path };
    });
  },
};

// Bundled CommonJS calls require, which an ES module lacks.
export const REQUIRE_BANNER = { js: "import { createRequire as __lakenRequire } from 'node:module'; const require = __lakenRequire(import.meta.url);" };
