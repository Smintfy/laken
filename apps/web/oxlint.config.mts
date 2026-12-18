import { next, tests } from "@laken/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
  ...next,
  overrides: [tests],
});
