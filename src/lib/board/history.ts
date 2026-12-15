// Undo and redo over immutable values. It keeps whole values, so it needs to know nothing about
// what they hold or how they change.

/**
 * How a change enters the history: as a step of its own, as part of the run of changes that share
 * a key (a drag, typing in one field), or not at all.
 */
export type Entry = "step" | { join: string } | "none";

/** The oldest step goes when there would be more. */
const MAX_STEPS = 100;

export class History<T> {
  private past: Array<T> = [];
  private future: Array<T> = [];
  /** The key of the open run: a change with it joins the last step. */
  private run: string | null = null;

  /** Call before applying a change, with what the board showed before it. */
  record(before: T, entry: Entry): void {
    if (entry === "none") { return; }
    const key = entry === "step" ? null : entry.join;
    // The last step already holds what came before the run.
    if (key !== null && key === this.run) { return; }
    this.past.push(before);
    if (this.past.length > MAX_STEPS) { this.past.shift(); }
    this.future = [];
    this.run = key;
  }

  /** Ends the current run: the next change with the same key is a step of its own. */
  seal(): void {
    this.run = null;
  }

  /** What to go back to, or null when there is nothing to undo. `now` becomes what redo goes back to. */
  undo(now: T): T | null {
    return this.travel(this.past, this.future, now);
  }

  /** What to go forward to, or null when there is nothing to redo. `now` becomes what undo goes back to. */
  redo(now: T): T | null {
    return this.travel(this.future, this.past, now);
  }

  private travel(from: Array<T>, to: Array<T>, now: T): T | null {
    this.seal();
    const back = from.pop();
    if (back === undefined) { return null; }
    to.push(now);
    return back;
  }
}
