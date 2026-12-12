import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Vendored from claude-pxl by scripts/sync-pxl.mjs; kept byte-identical to upstream.
    "src/lib/pxl/core/**",
    "src/lib/pxl/*.generated.ts",
    "test/pxl/upstream/**",
  ]),
]);

export default eslintConfig;
