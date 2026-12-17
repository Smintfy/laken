export const PATH_SAFE_NAME = /^[\w-][\w. -]*$/;

export function pathNames(path: string): Array<string> | null {
  const parts = path.split("/");
  return parts.every((part) => PATH_SAFE_NAME.test(part)) ? parts : null;
}
