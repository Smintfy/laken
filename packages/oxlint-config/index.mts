import cloudflare from "@cloudflare/oxlint-config";
import landmines from "@interfere/landmines/configs/recommended.json" with { type: "json" };
import type { OxlintConfig, OxlintOverride } from "oxlint";

const landminesRules = Object.fromEntries(
  Object.keys(landmines.rules).map((rule) => [rule, "error"] as const),
);

// oxlint resolves a plugin's name from the config that uses it, which does not depend on the plugin.
const landminesPlugins = landmines.jsPlugins.map((plugin) => ({ ...plugin, specifier: import.meta.resolve(plugin.specifier) }));

export const base = {
  extends: [cloudflare, { jsPlugins: landminesPlugins, rules: landminesRules }],
  env: cloudflare.env,
  ignorePatterns: [...cloudflare.ignorePatterns, ".claude/**"],
  plugins: cloudflare.plugins ?? [],
  rules: {
    "import/no-anonymous-default-export": "error",
  },
} satisfies OxlintConfig;

export const aria = {
  "jsx-a11y/aria-props": "error",
  "jsx-a11y/aria-proptypes": "error",
  "jsx-a11y/aria-unsupported-elements": "error",
  "jsx-a11y/role-has-required-aria-props": "error",
  "jsx-a11y/role-supports-aria-props": "error",
} satisfies OxlintConfig["rules"];

/** A Next app: `base`, its build folders, the aria rules and the nextjs plugin. */
export const next = {
  ...base,
  ignorePatterns: [...base.ignorePatterns, ".next/**", "out/**", "build/**", "next-env.d.ts"],
  plugins: [...base.plugins, "nextjs"],
  rules: {
    ...base.rules,
    ...aria,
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
} satisfies OxlintConfig;

export const tests = {
  files: ["test/**/*.test.ts"],
  rules: {
    "typescript/no-floating-promises": [
      "error",
      {
        allowForKnownSafeCalls: [
          { from: "package", name: ["describe", "it", "suite", "test"], package: "node:test" },
        ],
      },
    ],
  },
} satisfies OxlintOverride;
