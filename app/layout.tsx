import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "One-Click Audio Enhancer",
  description: "Clean, level, and polish voice recordings in one click.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
