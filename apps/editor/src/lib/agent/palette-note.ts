import type { PaletteData } from "../board/doc.ts";
import type { PaletteNote } from "./tools.ts";

type NoteColor = { key: string; hex: string; name: string };

export function paletteNote({ title, colors }: PaletteData, seeded: boolean): PaletteNote | null {
  return colors.length === 0 ? null : { title, colors: [...colors], seeded };
}

export function paletteCode(colors: ReadonlyArray<NoteColor>): string {
  const lines = colors.map(({ key, hex, name }) => {
    const said = name.replaceAll(/\s+/g, " ").trim();
    return `  ${JSON.stringify(key)}: ${JSON.stringify(hex)},${said === "" ? "" : ` // ${said}`}`;
  });
  return ["use([]);", "pal({", ...lines, "});"].join("\n");
}

export function paletteNoteText({ title, colors, seeded }: PaletteNote): string {
  const head = seeded
    ? `[Palette ${JSON.stringify(title)} from the user's board. art.js starts with it, below. Keep these two statements first in the file, their keys and colors unchanged, and draw the piece with its keys. Where the user named a color, its comment says what it is for.]`
    : `[Palette ${JSON.stringify(title)} from the user's board, as it is now. This piece is linked to it, and art.js has colors of its own. Draw what you add or change with the palette's colors. Leave the colors art.js already has unless the user asks to move the piece onto the palette.]`;
  return `${head}\n\`\`\`js\n${paletteCode(colors)}\n\`\`\``;
}
