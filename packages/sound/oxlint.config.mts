import { base, tests } from "@laken/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  ...base,
  overrides: [
    {
      // The tab imports the schema and the render's facts, so core may use no Node or DOM API.
      files: ["src/core/**"],
      rules: {
        "no-restricted-imports": ["error", {
          patterns: [{
            regex: "^(node:|(fs|path|os|child_process|worker_threads|crypto|url|util|stream|buffer|http|https|net|events|module|process|zlib)(/|$)|node-web-audio-api$|@web-kits/audio$)",
            message: "The sound core may use no Node or DOM API, and neither audio package.",
          }],
        }],
        "no-restricted-globals": ["error",
          { name: "window", message: "The sound core may use no DOM API." },
          { name: "document", message: "The sound core may use no DOM API." },
          { name: "navigator", message: "The sound core may use no DOM API." },
          { name: "self", message: "The sound core may use no DOM API." },
          { name: "process", message: "The sound core may use no Node API." },
          { name: "Buffer", message: "The sound core may use no Node API." },
          { name: "require", message: "The sound core may use no Node API." },
        ],
      },
    },
    tests,
  ],
});
