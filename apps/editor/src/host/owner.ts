import { link, mkdir, readFile, rename, rm, rmdir } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { isCode, names, readJson, writeDurable } from "./disk.ts";

const ownerSchema = z.object({ pid: z.number().int(), url: z.string(), root: z.string(), started: z.number() });
type Owner = z.infer<typeof ownerSchema>;

export type Owned = { kind: "owned"; release: () => Promise<void> } | { kind: "held"; url: string };

const ATTEMPTS = 3;
const TAKEOVER_WAIT_MS = 50;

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

type Holder = { kind: "none" } | { kind: "dead" } | { kind: "live"; url: string };

async function holder(path: string): Promise<Holder> {
  let text;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (isCode(error, "ENOENT")) { return { kind: "none" }; }
    throw error;
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { kind: "dead" };
  }
  const record = ownerSchema.safeParse(json).data;
  return record !== undefined && record.pid !== process.pid && alive(record.pid) ? { kind: "live", url: record.url } : { kind: "dead" };
}

async function whileNoOtherHostTakesOver(root: string, record: Owner, work: () => Promise<void>): Promise<boolean> {
  const taking = join(root, "owner.taking.tmp");
  const staged = join(root, `owner.${record.pid}.taking.tmp`);
  const mine = `${record.pid}-${record.started}.json`;
  await rm(staged, { recursive: true, force: true });
  await mkdir(staged);
  await writeDurable(join(staged, mine), JSON.stringify(record));
  try {
    for (const theirs of await names(taking)) {
      if ((await holder(join(taking, theirs))).kind === "live") { return false; }
      await rm(join(taking, theirs), { force: true });
    }
    try {
      // Windows renames a folder only onto no folder.
      await rmdir(taking).catch((error: unknown) => { if (!isCode(error, "ENOENT")) { throw error; } });
      await rename(staged, taking);
    } catch (error) {
      if (isCode(error, "ENOTEMPTY", "EEXIST", "EPERM")) { return false; }
      throw error;
    }
    try {
      await work();
    } finally {
      await rm(join(taking, mine), { force: true });
      await rmdir(taking).catch(() => undefined);
    }
    return true;
  } finally {
    await rm(staged, { recursive: true, force: true });
  }
}

export async function own(root: string, url: string): Promise<Owned> {
  await mkdir(root, { recursive: true });
  const path = join(root, "owner.json");
  const record: Owner = { pid: process.pid, url, root, started: Date.now() };
  const beside = join(root, `owner.${process.pid}.tmp`);
  await writeDurable(beside, JSON.stringify(record));
  try {
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      if (await linkExclusive(beside, path)) {
        return {
          kind: "owned",
          release: async () => {
            const held = await readJson(path, ownerSchema);
            if (held?.pid === process.pid) { await rm(path, { force: true }); }
          },
        };
      }
      const held = await holder(path);
      if (held.kind === "live") { return { kind: "held", url: held.url }; }
      if (held.kind !== "dead") { continue; }
      const alone = await whileNoOtherHostTakesOver(root, record, async () => {
        if ((await holder(path)).kind === "dead") { await rm(path, { force: true }); }
      });
      if (!alone) { await new Promise((resolve) => { setTimeout(resolve, TAKEOVER_WAIT_MS); }); }
    }
    throw new Error(`${path} keeps coming back`);
  } finally {
    await rm(beside, { force: true });
  }
}
