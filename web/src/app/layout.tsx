import type { Metadata } from "next";
import { Geist_Mono, Inter } from "next/font/google";
import "./globals.css";

// Every word, headings too, like Omniscient (its src/app/layout.tsx and docs/brand.md).
// opsz gives headings Inter's display cut, which is drawn for tight, heavy setting.
const inter = Inter({ variable: "--font-inter", subsets: ["latin"], display: "swap", axes: ["opsz"] });
// Code, keys and ids.
const mono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"], weight: ["400", "500"], display: "swap" });

export const metadata: Metadata = {
  title: "Morning Telos",
  description: "Telos is the AI assistant for your whole company. It connects to your apps and gets work done for every team.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${inter.variable} ${mono.variable} h-full`}>
      <body className="min-h-full font-sans text-[14px] leading-normal">{children}</body>
    </html>
  );
}
