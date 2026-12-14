/** The key belongs to whatever has focus: a text field, a menu, a slider or a dialog. */
export function handlesOwnKeys(target: EventTarget | null): boolean {
  return (
    // oxlint-disable-next-line @nkzw/no-instanceof -- DOM type narrowing
    target instanceof HTMLElement &&
    (target.isContentEditable || target.closest("input, textarea, select, [role='menu'], [role='slider'], [role='dialog'], [role='alertdialog']") !== null)
  );
}
