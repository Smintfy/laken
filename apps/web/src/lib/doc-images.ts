import { readFileSync } from "node:fs";
import path from "node:path";

/** A picture in a docs page: where the site serves it, and the size it is shown at in CSS pixels. */
export interface DocImage {
  src: string;
  width: number;
  height: number;
}

const PUBLIC = "../public/";
const MP4_BRAND_AT = 4;
const MP4_BRAND = Buffer.from("ftyp");
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_WIDTH_AT = 16;
const PNG_HEIGHT_AT = 20;

/**
 * A page names a picture by its path from content/, as GitHub needs: `../public/shots/name@2x.png`.
 * The site serves public/ at its root. A file named @2x holds two pixels for each CSS pixel, so a
 * screenshot taken at twice the size shows at the size of the app. A path outside public/, a missing
 * file and a file that is not a PNG each fail the build.
 */
export function docImage(url: string, from: string): DocImage {
  if (!url.startsWith(PUBLIC)) { throw new Error(`${from} shows ${url}, which is not under ${PUBLIC}`); }
  const name = url.slice(PUBLIC.length);
  const bytes = readFileSync(path.join(process.cwd(), "public", name));
  if (!bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) { throw new Error(`${from} shows ${url}, which is not a PNG`); }
  const scale = name.endsWith("@2x.png") ? 2 : 1;
  return { src: `/${name}`, width: bytes.readUInt32BE(PNG_WIDTH_AT) / scale, height: bytes.readUInt32BE(PNG_HEIGHT_AT) / scale };
}

/**
 * A page shows a film as a picture that links to it: `[![alt](../public/shots/name@2x.png)](../public/films/name.mp4)`.
 * GitHub shows the picture, and the site plays the film in its place. A path outside public/, a missing
 * file and a file that is not an MP4 each fail the build.
 */
export function docFilm(url: string, from: string): string {
  if (!url.startsWith(PUBLIC)) { throw new Error(`${from} plays ${url}, which is not under ${PUBLIC}`); }
  const name = url.slice(PUBLIC.length);
  const bytes = readFileSync(path.join(process.cwd(), "public", name));
  if (!bytes.subarray(MP4_BRAND_AT, MP4_BRAND_AT + MP4_BRAND.length).equals(MP4_BRAND)) { throw new Error(`${from} plays ${url}, which is not an MP4`); }
  return `/${name}`;
}

export const isFilm = (url: string) => url.endsWith(".mp4");
