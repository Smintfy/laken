import cloudflare from "@cloudflare/oxlint-config";
import landmines from "@interfere/landmines/configs/recommended.json" with { type: "json" };
import { defineConfig } from "oxlint";

const landminesRules = Object.fromEntries(
  Object.keys(landmines.rules).map((rule) => [rule, "error"] as const),
);

export default defineConfig({
  extends: [cloudflare, { jsPlugins: landmines.jsPlugins, rules: landminesRules }],
  env: cloudflare.env,
  ignorePatterns: [...cloudflare.ignorePatterns, ".next/**", "out/**", "build/**", "next-env.d.ts", ".claude/**"],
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
        "import/consistent-type-specifier-style": "off",
        "import/no-namespace": "off",
        "landmines/no-silent-catch": "off",
        "typescript/no-import-type-side-effects": "off",
        "typescript/no-unsafe-type-assertion": "off",
      },
    },
    {
      files: ["src/components/**", "src/lib/live/**", "src/app/*.tsx", "src/app/editor/**"],
      rules: {
        "no-restricted-imports": ["error", {
          patterns: [
            {
              group: ["@/host/**", "@/lib/host/**", "../host/**", "../../host/**", "@/lib/steer/{steer,mcp,save,local,memory}", "../steer/{steer,mcp,save,local,memory}.ts", "@/lib/agent/{chat-step,server-images,fetch-image}", "../agent/{chat-step,server-images,fetch-image}.ts"],
              message: "This runs on the host. A tab reaches it through the live link (src/lib/live).",
            },
            {
              group: ["@/lib/board/{store,runs,studios,reduce,board,agent-board}", "../board/{store,runs,studios,reduce,board,agent-board}.ts"],
              allowTypeImports: true,
              message: "The host runs the board. A tab may import this module's types only.",
            },
          ],
        }],
      },
    },
    {
      files: ["src/lib/engine/core/**"],
      rules: {
        "no-restricted-imports": ["error", {
          patterns: [{
            regex: "^(node:|(fs|path|os|child_process|worker_threads|crypto|url|util|stream|buffer|http|https|net|events|module|process|zlib)(/|$))",
            message: "The engine core may use no Node or DOM API.",
          }],
        }],
        "no-restricted-globals": ["error",
          { name: "window", message: "The engine core may use no DOM API." },
          { name: "document", message: "The engine core may use no DOM API." },
          { name: "navigator", message: "The engine core may use no DOM API." },
          { name: "self", message: "The engine core may use no DOM API." },
          { name: "process", message: "The engine core may use no Node API." },
          { name: "Buffer", message: "The engine core may use no Node API." },
          { name: "require", message: "The engine core may use no Node API." },
        ],
      },
    },
    {
      files: ["src/lib/engine/runtime/load.ts"],
      rules: {
        "no-eval": "off",
      },
    },
    {
      files: ["test/**/*.test.ts"],
      rules: {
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
