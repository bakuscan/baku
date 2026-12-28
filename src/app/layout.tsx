import type { Metadata, Viewport } from "next";
import { Geist_Mono } from "next/font/google";
import localFont from "next/font/local";

import { THEME_SCRIPT } from "@/lib/theme";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

import "./globals.css";

const satoshi = localFont({ src: "./fonts/Satoshi-Variable.woff2", variable: "--font-sans", weight: "300 900" });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
/** Pixel mono for small technical labels. */
const departure = localFont({ src: "./fonts/DepartureMono-Regular.woff2", variable: "--font-pixel", weight: "400" });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL || "http://localhost:3000"),
  title: { default: "Baku", template: "%s · Baku" },
  description:
    "Evidence-based due diligence for websites, crypto tokens and projects. Analytical indicators, not investment advice.",
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  themeColor: "#0f0e12",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`dark ${satoshi.variable} ${geistMono.variable} ${departure.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-full">
        <TooltipProvider delayDuration={200}>{children}</TooltipProvider>
        <Toaster position="bottom-right" />
      </body>
    </html>
  );
}
