// The text Claude reads after every change to the art file: what changed, and every error.
import type { AssetInfo, BuildState } from "../engine/runtime/protocol.ts";

const MAX_CHANGED = 40;
const MAX_ERRORS = 20;
const MAX_LOGS = 20;

function capped(lines: Array<string>, max: number, what: string): Array<string> {
  return lines.length > max ? [...lines.slice(0, max), `… and ${lines.length - max} more ${what}`] : lines;
}

function assetLine(a: AssetInfo): string {
  if (!a.result.ok) { return ""; }
  const anim = a.result.frames ? ` (${a.result.frames} frames, ${a.result.loopMs}ms)` : "";
  return `  ${a.kind} ${a.name} ${a.result.w}x${a.result.h}${anim}`;
}

export function buildReport(state: BuildState, file: string): { text: string; assets: number; errors: number } {
  const logs = state.logs.length ? ["console:", ...capped(state.logs.map((l) => `  ${l}`), MAX_LOGS, "lines")] : [];
  if (state.status === "failed") {
    return { text: [`${file} did not load, so nothing was built.`, `error: ${state.error.message}`, ...logs].join("\n"), assets: 0, errors: 1 };
  }

  const errors = [
    ...state.assets.flatMap((a) => (a.result.ok ? [] : [a.result.error.message])),
    ...state.sheets.flatMap((s) => (s.result.ok ? [] : [s.result.error.message])),
  ];
  const built = state.assets.filter((a) => a.result.ok);
  const changed = built.filter((a) => a.changed);
  const lines = [`${file} built in ${state.ms}ms: ${state.assets.length} assets, ${errors.length} errors.`];
  if (changed.length) { lines.push(`changed (${changed.length}):`, ...capped(changed.map(assetLine), MAX_CHANGED, "assets")); }
  else if (built.length) { lines.push("No asset's pixels changed."); }
  if (built.length > changed.length && changed.length) { lines.push(`${built.length - changed.length} other assets are unchanged.`); }
  lines.push(...capped(errors.map((e) => `error: ${e}`), MAX_ERRORS, "errors"), ...logs);
  return { text: lines.join("\n"), assets: state.assets.length, errors: errors.length };
}
