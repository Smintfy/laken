import { base, tests } from "@laken/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  ...base,
  overrides: [
    {
      files: ["src/core/**"],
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
      files: ["src/runtime/load.ts"],
      rules: {
        "no-eval": "off",
      },
    },
    tests,
  ],
});
