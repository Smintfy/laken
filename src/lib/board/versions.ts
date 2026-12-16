// The art a node had before. Each write by Laken's model or an outside agent keeps the art it
// replaces, and so does the first keystroke of a typing session; typing on within a session moves
// only its time. An agent lists them with history and restores one.
import type { ArtData, Author } from "./doc.ts";

/** Versions kept per node, besides its current art. */
export const MAX_VERSIONS = 20;
/** Typing that pauses this long starts a new session, so the art typed before it is kept. */
export const TYPING_SESSION_MS = 5 * 60_000;

export type Written = Pick<ArtData, "source" | "versions" | "wrote">;

/** `art` once `by` has written `source` at `at`. Unchanged when the source is. */
export function written(art: Written, source: string, by: Author, at: number): Written {
  if (source === art.source) { return art; }
  const typingOn = by === "user" && art.wrote?.by === "user" && at - art.wrote.at < TYPING_SESSION_MS;
  if (typingOn || art.source === "") { return { source, versions: art.versions, wrote: { by, at } }; }
  const kept = { source: art.source, by: art.wrote?.by ?? null, at: art.wrote?.at ?? null };
  return { source, versions: [...art.versions, kept].slice(-MAX_VERSIONS), wrote: { by, at } };
}
