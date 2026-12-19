import { next, tests } from "@laken/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  ...next,
  ignorePatterns: [...next.ignorePatterns, ".next-package/**"],
  overrides: [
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
              group: ["@laken/sound/runtime/*"],
              message: "Only the host renders sound. A tab may import @laken/sound/core/* and asks the host for a WAV.",
            },
            {
              group: ["@/lib/board/{store,runs,studios,reduce,board,agent-board,sounds}", "../board/{store,runs,studios,reduce,board,agent-board,sounds}.ts"],
              allowTypeImports: true,
              message: "The host runs the board. A tab may import this module's types only.",
            },
          ],
        }],
      },
    },
    {
      ...tests,
      rules: {
        "landmines/no-cold-start-in-test": ["error", { allow: { "test/host/process.test.ts": 3 } }],
        ...tests.rules,
      },
    },
  ],
});
