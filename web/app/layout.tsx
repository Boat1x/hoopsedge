import type { Metadata, Viewport } from "next";
import { Archivo, Doto } from "next/font/google";

import { DEMO } from "@/lib/env";

import "./globals.css";

const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--font-archivo", display: "swap" });
const doto = Doto({ subsets: ["latin"], weight: ["700", "800", "900"], variable: "--font-doto", display: "swap" });

export const metadata: Metadata = {
  title: { default: "hoopsedge", template: "%s | hoopsedge" },
  description: "Fair lines, props and same-game parlay prices from the hoopsedge NBA model, for you and your group.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#eceef0" },
    { media: "(prefers-color-scheme: dark)", color: "#16181b" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${archivo.variable} ${doto.variable}`}>
      <body>
        {DEMO && <div className="demo-flag">{process.env.HOOPSEDGE_ANALYSIS_FIXTURE === "1"
          ? "SAVED LIVE SNAPSHOT · November 2, 2026 · Fixed test clock · Not current offers"
          : process.env.HOOPSEDGE_UI_FIXTURE === "1" ? "LOCAL UI FIXTURE · Synthetic offers · Fixed clock · No real wagers"
          : "Demo data from web/fixtures. Nothing here is saved."}</div>}
        {children}
      </body>
    </html>
  );
}
