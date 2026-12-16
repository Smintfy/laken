import cloudflare from "@cloudflare/oxlint-config";
import landmines from "@interfere/landmines/configs/recommended.json" with { type: "json" };
import { defineConfig } from "oxlint";

const landminesRules = Object.fromEntries(
  Object.keys(landmines.rules).map((rule) => [rule, "error"] as const),
);

export default defineConfig({
  extends: [cloudflare, { jsPlugins: landmines.jsPlugins, rules: landminesRules }],
  env: cloudflare.env,
  ignorePatterns: [...cloudflare.ignorePatterns, ".next/**", "out/**", "build/**", "next-env.d.ts"],
  plugins: [...(cloudflare.plugins ?? []), "nextjs"],
  rules: {
    "import/no-anonymous-default-export": "error",
    "jsx-a11y/aria-props": "error",
    "jsx-a11y/aria-proptypes": "error",
    "jsx-a11y/aria-unsupported-elements": "error",
    "jsx-a11y/role-has-required-aria-props": "error",
    "jsx-a11y/role-supports-aria-props": "error",
    "nextjs/google-font-display": "error",
    "nextjs/google-font-preconnect": "error",
    "nextjs/inline-script-id": "error",
    "nextjs/next-script-for-ga": "error",
    "nextjs/no-assign-module-variable": "error",
    "nextjs/no-async-client-component": "error",
    "nextjs/no-before-interactive-script-outside-document": "error",
    "nextjs/no-css-tags": "error",
    "nextjs/no-document-import-in-page": "error",
    "nextjs/no-duplicate-head": "error",
    "nextjs/no-head-element": "error",
    "nextjs/no-head-import-in-document": "error",
    "nextjs/no-html-link-for-pages": "error",
    "nextjs/no-img-element": "error",
    "nextjs/no-page-custom-font": "error",
    "nextjs/no-script-component-in-head": "error",
    "nextjs/no-styled-jsx-in-document": "error",
    "nextjs/no-sync-scripts": "error",
    "nextjs/no-title-in-document-head": "error",
    "nextjs/no-typos": "error",
    "nextjs/no-unwanted-polyfillio": "error",
  },
  overrides: [
    {
      files: ["src/components/ui/**"],
      rules: {
        // shadcn generates these files; they stay stock so later `shadcn add` output matches.
        "import/consistent-type-specifier-style": "off",
        "import/no-namespace": "off",
        "landmines/no-silent-catch": "off",
        "typescript/no-import-type-side-effects": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      files: ["test/**/*.test.ts"],
      rules: {
        // A host started again is what these tests check: reading the folder back, an interrupted run, a new epoch.
        "landmines/no-cold-start-in-test": ["error", { allow: { "test/host/process.test.ts": 3 } }],
        "typescript/no-floating-promises": [
          "error",
          {
            allowForKnownSafeCalls: [
              { from: "package", name: ["describe", "it", "suite", "test"], package: "node:test" },
            ],
          },
        ],
      },
    },
  ],
});
