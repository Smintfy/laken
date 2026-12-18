"use client";

import { ThemeProvider as NextThemesProvider } from "next-themes";
import type { ReactNode } from "react";

export function ThemeProvider({ children }: { children: ReactNode }) {
  return (
    <NextThemesProvider
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
      // The script only does its work in the server's HTML. Rendered by the client, it is inert data, and React does not warn about a script tag.
      scriptProps={typeof window === "undefined" ? undefined : { type: "text/plain" }}
    >
      {children}
    </NextThemesProvider>
  );
}
