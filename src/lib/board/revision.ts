// A revision names one version of an art file by its text: the same text always has the same
// name, so a name read earlier still says whether the file has changed since.
import { z } from "zod";

export const revSchema = z.string().regex(/^[0-9a-z]{1,16}$/).brand<"Rev">();
export type Rev = z.infer<typeof revSchema>;

/** The revision of `source`: two lanes of FNV-1a, so two versions an edit apart never share a name in practice. */
export function revOf(source: string): Rev {
  let a = 0x81_1c_9d_c5, b = 0x01_00_01_93 ^ source.length;
  for (let i = 0; i < source.length; i++) {
    const c = source.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01_00_01_93);
    b = Math.imul(b ^ c, 0x01_00_01_9d);
  }
  return revSchema.parse((a >>> 0).toString(36) + (b >>> 0).toString(36).padStart(7, "0"));
}
