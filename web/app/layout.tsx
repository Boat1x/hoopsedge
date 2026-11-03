import type { Metadata, Viewport } from "next";
import { Archivo } from "next/font/google";

import { BRAND } from "@/lib/brand";
import { DEMO } from "@/lib/env";

import "./globals.css";

const archivo = Archivo({ subsets: ["latin"], axes: ["wdth"], variable: "--font-archivo", display: "swap" });

// Absolute URLs for share previews. The current deployment stays the default
// until a new domain is migrated (redirects, auth URLs and links together).
const SITE = process.env.NEXT_PUBLIC_SITE_URL
  || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "https://hoopsedge.vercel.app");

export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: { default: BRAND.product, template: `%s · ${BRAND.product}` },
  description: BRAND.description,
  applicationName: BRAND.product,
  appleWebApp: { title: BRAND.name, statusBarStyle: "black-translucent" },
  openGraph: { title: BRAND.product, description: BRAND.description, siteName: BRAND.product, type: "website" },
  twitter: { card: "summary_large_image", title: BRAND.product, description: BRAND.description },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: BRAND.colors.paper },
    { media: "(prefers-color-scheme: dark)", color: BRAND.colors.night },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={archivo.variable}>
      <body>
        {DEMO && <div className="demo-flag">{process.env.HOOPSEDGE_DATE_FIXTURE === "1" ? "DATE REGRESSION FIXTURE · Saved schedule and recorded analysis · Not current offers" : process.env.HOOPSEDGE_ANALYSIS_FIXTURE === "1"
          ? "SAVED LIVE SNAPSHOT · November 2, 2026 · Fixed test clock · Not current offers"
          : process.env.HOOPSEDGE_UI_FIXTURE === "1" ? "LOCAL UI FIXTURE · Synthetic offers · Fixed clock · No real wagers"
          : "Demo data from web/fixtures. Nothing here is saved."}</div>}
        {children}
      </body>
    </html>
  );
}
