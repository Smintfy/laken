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
