"use client";

import { useTheme } from "next-themes";

import { Moon, Sun } from "@laken/ui/components/icons";
import { Button } from "@laken/ui/components/ui/button";

/** Switches between the light and dark theme. The site follows the system until a visitor picks one. */
export function ThemeToggle({ size = "icon-lg" }: { size?: "icon" | "icon-lg" }) {
  const { resolvedTheme, setTheme } = useTheme();
  return (
    <Button variant="secondary" size={size} aria-label="Toggle dark theme" onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
      <Moon className="dark:hidden" />
      <Sun className="hidden dark:block" />
    </Button>
  );
}
