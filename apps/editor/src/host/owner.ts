import { link, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { isCode, readJson, writeDurable } from "./disk.ts";

const ownerSchema = z.object({ pid: z.number().int(), url: z.string(), root: z.string(), started: z.number() });

export type Owned = { kind: "owned"; release: () => Promise<void> } | { kind: "held"; url: string };

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // The process is there, run by another user.
    return isCode(error, "EPERM");
  }
}

async function linkExclusive(from: string, to: string): Promise<boolean> {
  try {
    await link(from, to);
    return true;
  } catch (error) {
    if (isCode(error, "EEXIST")) { return false; }
    throw error;
  }
}

export async function own(root: string, url: string): Promise<Owned> {
  await mkdir(root, { recursive: true });
  const path = join(root, "owner.json");
  const beside = join(root, `owner.${process.pid}.tmp`);
  await writeDurable(beside, JSON.stringify({ pid: process.pid, url, root, started: Date.now() }));
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (await linkExclusive(beside, path)) {
        return {
          kind: "owned",
          release: async () => {
            const record = await readJson(path, ownerSchema);
            if (record?.pid === process.pid) { await rm(path, { force: true }); }
          },
        };
      }
      const held = await readJson(path, ownerSchema);
      if (held !== undefined && held.pid !== process.pid && alive(held.pid)) { return { kind: "held", url: held.url }; }
      await rm(path, { force: true });
    }
    throw new Error(`${path} keeps coming back`);
  } finally {
    await rm(beside, { force: true });
  }
}
