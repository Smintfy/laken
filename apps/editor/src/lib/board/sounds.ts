import { parseSoundDefinition } from "@laken/sound/core/schema";
import type { SoundDefinition } from "@laken/sound/core/schema";
import type { SoundRender } from "@laken/sound/core/stats";
import type { SoundTake } from "./doc.ts";

/** What renders a checked definition to a WAV and its facts: the host's renderer child. */
export interface SoundRendering {
  render(definition: SoundDefinition): Promise<SoundRender>;
}

export type Heard = { ok: true; take: SoundTake } | { ok: false; problems: Array<string> };

const SILENT = "the render is silent: no sample reaches -54 dBFS, so there is nothing to store. Raise a gain, lengthen an envelope, or open a filter that cuts the whole source";

function problemsOf(error: unknown): Array<string> {
  if (error instanceof Error) {
    const listed = "problems" in error && Array.isArray(error.problems) ? error.problems.filter((p): p is string => typeof p === "string") : [];
    return listed.length > 0 ? listed : [error.message];
  }
  return [String(error)];
}

/** Turns a definition into a take: checked, rendered once, and refused when broken or silent. Nothing is stored here. */
export class Sounds {
  private readonly renderer: SoundRendering;

  constructor(renderer: SoundRendering) {
    this.renderer = renderer;
  }

  async take(input: unknown): Promise<Heard> {
    const parsed = parseSoundDefinition(input);
    if (!parsed.ok) { return { ok: false, problems: parsed.problems }; }
    let render: SoundRender;
    try {
      render = await this.renderer.render(parsed.definition);
    } catch (error) {
      return { ok: false, problems: problemsOf(error) };
    }
    const { wav, ...facts } = render;
    if (facts.silent) { return { ok: false, problems: [SILENT] }; }
    return { ok: true, take: { id: crypto.randomUUID(), definition: parsed.definition, facts, wav } };
  }
}
