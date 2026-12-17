import type { Metadata } from "next";
import { VT323 } from "next/font/google";
import "./globals.css";
import { DevTools } from "@/components/dev-tools";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@laken/ui/components/ui/sonner";
import { cn } from "@laken/ui/lib/utils";

const vt323 = VT323({
  variable: "--font-sans",
  weight: "400",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Laken",
  description: "An AI pixel art studio: describe sprites, scenes and animations, and watch Claude paint them.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The theme script sets a class and color-scheme on <html> before React hydrates.
    <html
      lang="en"
      suppressHydrationWarning
      className={cn("h-full", "antialiased", vt323.variable, "font-sans")}
    >
      <body className="min-h-full flex flex-col">
        <ThemeProvider>
          {children}
          <Toaster position="top-center" />
        </ThemeProvider>
        <DevTools />
      </body>
    </html>
  );
}
