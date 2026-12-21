import type { Metadata, Viewport } from "next";
import { Fraunces, Inter, JetBrains_Mono } from "next/font/google";

import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
const fraunces = Fraunces({
  subsets: ["latin"],
  variable: "--font-fraunces",
  display: "swap",
  axes: ["SOFT", "opsz"],
});
const jetbrains = JetBrains_Mono({ subsets: ["latin"], variable: "--font-jetbrains", display: "swap" });

export const metadata: Metadata = {
  title: "Owen",
  description: "Everything I'm doing — notes, journal and goals.",
};

export const viewport: Viewport = {
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#eeebe4" },
    { media: "(prefers-color-scheme: dark)", color: "#121211" },
  ],
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

/*
 * Applies the device's Appearance choice before first paint, so a dark-mode
 * choice on a light-mode OS never flashes white. Kept tiny and defensive:
 * storage can throw in private windows. See components/Appearance.tsx.
 */
const APPEARANCE_SCRIPT = `try{var t=localStorage.getItem("np:theme"),a=localStorage.getItem("np:accent"),d=document.documentElement;if(t==="light"||t==="dark")d.dataset.theme=t;if(a&&/^[a-z]+$/.test(a))d.dataset.accent=a}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${fraunces.variable} ${jetbrains.variable}`}
      // The appearance script sets data-* attributes the server can't know.
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: APPEARANCE_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
