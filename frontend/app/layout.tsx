import type { Metadata, Viewport } from "next";
import { Manrope } from "next/font/google";
import { SoundEffects } from "@/components/ui/sound";
import "./globals.css";

const manrope = Manrope({
  variable: "--font-manrope",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

export const metadata: Metadata = {
  title: "Saves Central",
  description: "Browse saved social media posts",
};

export const viewport: Viewport = {
  themeColor: "#f7f7f6",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${manrope.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <a href="#main-content" className="skip-link">
          Skip to saved posts
        </a>
        <SoundEffects>{children}</SoundEffects>
      </body>
    </html>
  );
}
