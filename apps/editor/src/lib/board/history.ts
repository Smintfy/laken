export type Entry = "step" | { join: string } | "none";

const MAX_STEPS = 100;

export class History<T> {
  private past: Array<T> = [];
  private future: Array<T> = [];
  private run: string | null = null;

  record(before: T, entry: Entry): void {
    if (entry === "none") { return; }
    const key = entry === "step" ? null : entry.join;
    if (key !== null && key === this.run) { return; }
    this.past.push(before);
    if (this.past.length > MAX_STEPS) { this.past.shift(); }
    this.future = [];
    this.run = key;
  }

  seal(): void {
    this.run = null;
  }

  undo(now: T): T | null {
    return this.travel(this.past, this.future, now);
  }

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
