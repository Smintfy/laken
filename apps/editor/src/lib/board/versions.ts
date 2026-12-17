import type { ArtData, Author } from "./doc.ts";

export const MAX_VERSIONS = 20;
export const TYPING_SESSION_MS = 5 * 60_000;

export type Written = Pick<ArtData, "source" | "versions" | "wrote">;

export function written(art: Written, source: string, by: Author, at: number): Written {
  if (source === art.source) { return art; }
  const typingOn = by === "user" && art.wrote?.by === "user" && at - art.wrote.at < TYPING_SESSION_MS;
  if (typingOn || art.source === "") { return { source, versions: art.versions, wrote: { by, at } }; }
  const kept = { source: art.source, by: art.wrote?.by ?? null, at: art.wrote?.at ?? null };
  return { source, versions: [...art.versions, kept].slice(-MAX_VERSIONS), wrote: { by, at } };
}
