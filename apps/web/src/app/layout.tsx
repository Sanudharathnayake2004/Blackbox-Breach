import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Blackbox Breach",
  description:
    "Same-room social deduction and cooperative crisis party game for 4–10 players.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#0A0B0E] text-zinc-100 antialiased">
        {children}
      </body>
    </html>
  );
}
