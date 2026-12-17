// One host per data folder: two would each hold boards in memory and save over each other. The
// owner record names the process that holds the folder; a record whose process is gone is stale.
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

/**
 * Takes data folder `root` for this process, which serves at `url`. Held, with the owner's url,
 * when a live process has it.
 */
export async function own(root: string, url: string): Promise<Owned> {
  await mkdir(root, { recursive: true });
  const path = join(root, "owner.json");
  // Written whole beside the record, then linked to its name: the record never shows half written.
  const beside = join(root, `owner.${process.pid}.tmp`);
  await writeDurable(beside, JSON.stringify({ pid: process.pid, url, root, started: Date.now() }));
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await link(beside, path);
        return {
          kind: "owned",
          release: async () => {
            const record = await readJson(path, ownerSchema);
            if (record?.pid === process.pid) { await rm(path, { force: true }); }
          },
        };
      } catch (error) {
        if (!isCode(error, "EEXIST")) { throw error; }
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
