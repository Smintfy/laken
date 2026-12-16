// The names of the files Laken writes into a game's folder. A slot of the Assets panel names its
// files, and the server checks every path it writes, by this one rule.

/** One folder or file name. No leading dot, so no `..`, no hidden files, and no separators of any system. */
export const FILE_NAME = /^[\w-][\w. -]*$/;

/** The names in a relative path joined by "/", or null when one is not a file name. */
export function pathNames(path: string): Array<string> | null {
  const parts = path.split("/");
  return parts.every((part) => FILE_NAME.test(part)) ? parts : null;
}
