export const FILE_NAME = /^[\w-][\w. -]*$/;

export function pathNames(path: string): Array<string> | null {
  const parts = path.split("/");
  return parts.every((part) => FILE_NAME.test(part)) ? parts : null;
}
