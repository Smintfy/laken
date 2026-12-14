import { useEffect, useEffectEvent } from "react";

import { handlesOwnKeys } from "./handles-own-keys";

/** Keys the page would also scroll with. */
const SCROLL_KEYS = new Set([" ", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);

/** Runs the action for a key pressed without a modifier, unless whatever has focus handles the key itself. */
export function useShortcuts(actions: Partial<Record<string, () => void>>) {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey || handlesOwnKeys(event.target)) { return; }
    const action = actions[event.key];
    if (!action) { return; }
    if (SCROLL_KEYS.has(event.key)) { event.preventDefault(); }
    action();
  });
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => onKeyDown(event);
    // Space would also click a focused button when released.
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === " " && !handlesOwnKeys(event.target)) { event.preventDefault(); }
    };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
    };
  }, []);
}
