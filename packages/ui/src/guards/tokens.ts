import { readFileSync } from "node:fs";

export type Theme = "light" | "dark";

const SELECTORS: Record<Theme, string> = { light: ":root", dark: ".dark" };

/** The custom properties each theme's block in tokens.css sets, by name. */
export function themeTokens(): Record<Theme, Map<string, string>> {
  const css = readFileSync(new URL("../styles/tokens.css", import.meta.url), "utf8");
  const block = (theme: Theme) => {
    const start = css.indexOf(`${SELECTORS[theme]} {`);
    if (start === -1) { throw new Error(`tokens.css has no ${SELECTORS[theme]} block`); }
    const body = css.slice(start, css.indexOf("\n}", start));
    return new Map([...body.matchAll(/^\s*(--[\w-]+):\s*(.+);$/gm)].map(([, name, value]) => [name, value]));
  };
  return { light: block("light"), dark: block("dark") };
}
