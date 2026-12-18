import type { Metadata } from "next";
import { VT323 } from "next/font/google";
import "./globals.css";
import { cn } from "@laken/ui/lib/utils";
import { ThemeProvider } from "@/components/theme-provider";
import { SITE } from "@/lib/site";

const vt323 = VT323({
  variable: "--font-sans",
  weight: "400",
  subsets: ["latin"],
});

const DESCRIPTION = "A pixel-art studio that runs on your machine, next to your game.";

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { default: "Laken", template: "%s — Laken" },
  description: DESCRIPTION,
  openGraph: { title: "Laken", description: DESCRIPTION },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The theme script sets a class and color-scheme on <html> before React hydrates.
    <html lang="en" suppressHydrationWarning className={cn("antialiased", vt323.variable, "font-sans")}>
      <body className="min-h-dvh bg-board text-ground-foreground">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
