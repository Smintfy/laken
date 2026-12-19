import { spawnSync } from "node:child_process";

export interface Wav {
  riff: string;
  format: number;
  channels: number;
  sampleRate: number;
  byteRate: number;
  bits: number;
  samples: Int16Array;
}

/** Reads a canonical 44-byte-header PCM WAV, as a player would. */
export function readWav(bytes: Uint8Array): Wav {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  const size = view.getUint32(40, true);
  if (text(8) !== "WAVE" || text(12) !== "fmt " || text(36) !== "data" || view.getUint32(4, true) !== 36 + size || bytes.length !== 44 + size) { throw new Error("not a canonical WAV"); }
  const samples = new Int16Array(size / 2);
  for (let i = 0; i < samples.length; i++) { samples[i] = view.getInt16(44 + i * 2, true); }
  return { riff: text(0), format: view.getUint16(20, true), channels: view.getUint16(22, true), sampleRate: view.getUint32(24, true), byteRate: view.getUint32(28, true), bits: view.getUint16(34, true), samples };
}

/** The sound children this test process runs, with their command lines. */
export function soundChildren(): Array<{ pid: number; args: string }> {
  return spawnSync("ps", ["-A", "-ww", "-o", "pid=,ppid=,args="], { encoding: "utf8" }).stdout.split("\n").flatMap((line) => {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    return match !== null && Number(match[2]) === process.pid && match[3].includes("runtime/child.ts") ? [{ pid: Number(match[1]), args: match[3] }] : [];
  });
}

export const sleep = (ms: number) => new Promise((done) => { setTimeout(done, ms); });

export async function until(condition: () => boolean, what: string): Promise<void> {
  for (let tries = 0; tries < 100; tries++) {
    if (condition()) { return; }
    await sleep(20);
  }
  throw new Error(`timed out waiting for ${what}`);
}
