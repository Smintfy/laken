import { base, tests } from "@laken/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  ...base,
  overrides: [tests],
});
