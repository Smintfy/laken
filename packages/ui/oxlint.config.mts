import { aria, base, tests } from "@laken/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  ...base,
  ignorePatterns: [...base.ignorePatterns, "src/lib/cn-tables.ts"],
  rules: {
    ...base.rules,
    ...aria,
  },
  overrides: [
    {
      files: ["src/components/ui/**"],
      rules: {
        "import/consistent-type-specifier-style": "off",
        "import/no-namespace": "off",
        "landmines/no-silent-catch": "off",
        "typescript/no-import-type-side-effects": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    tests,
  ],
});
