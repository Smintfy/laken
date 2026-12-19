import { spawnSync } from "node:child_process";

/** The pids of the sound children process `pid` started, read from ps. */
export const soundChildrenOf = (pid: number | undefined): Array<number> => spawnSync("ps", ["-A", "-ww", "-o", "pid=,ppid=,args="], { encoding: "utf8" }).stdout.split("\n").flatMap((line) => {
  const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
  return match !== null && Number(match[2]) === pid && match[3].includes("sound/src/runtime/child") ? [Number(match[1])] : [];
});
