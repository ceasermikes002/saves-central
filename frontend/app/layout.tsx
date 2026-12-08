import type { Metadata, Viewport } from "next";
import { Outfit } from "next/font/google";
import { SoundEffects } from "@/components/ui/sound";
import "./globals.css";

const outfit = Outfit({
  variable: "--font-outfit",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Saves Central — A quiet desk for everything you save",
  description:
    "Import your saved social posts into a fast, personal library. Browse collections without the feed and organize unassigned saves.",
};

export const viewport: Viewport = {
  themeColor: "#FFFDF8",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${outfit.variable} h-full antialiased`}
    >
      <body suppressHydrationWarning className="min-h-full flex flex-col">
        <a href="#main-content" className="skip-link">
          Skip to main content
        </a>
        <SoundEffects>{children}</SoundEffects>
      </body>
    </html>
  );
}
