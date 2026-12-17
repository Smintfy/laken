import { base, tests } from "@laken/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  ...base,
  ignorePatterns: [...base.ignorePatterns, "out/**"],
  overrides: [
    {
      // Written for any Node, so that an old one can say which version Laken needs.
      files: ["bin/laken.cjs"],
      rules: { "no-var": "off", "typescript/no-require-imports": "off" },
    },
    tests,
  ],
});
