import type { Metadata } from "next";
import { VT323 } from "next/font/google";
import "./globals.css";
import { cn } from "@laken/ui/lib/utils";

const vt323 = VT323({
  variable: "--font-sans",
  weight: "400",
  subsets: ["latin"],
});

const DESCRIPTION = "A pixel-art studio that runs on your machine, next to your game.";

export const metadata: Metadata = {
  title: { default: "Laken", template: "%s · Laken" },
  description: DESCRIPTION,
  openGraph: { title: "Laken", description: DESCRIPTION },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={cn("antialiased", vt323.variable, "font-sans")}>
      <body className="min-h-dvh bg-board text-ground-foreground">{children}</body>
    </html>
  );
}
