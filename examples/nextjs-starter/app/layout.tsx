import type { ReactNode } from "react";
import { headers } from "next/headers";
import "./globals.css";

export const metadata = { title: "Private payments on Stellar Testnet" };

export default async function RootLayout({ children }: { children: ReactNode }) {
  await headers(); // rendered per request, so every page gets its own CSP nonce
  return <html lang="en"><body>{children}</body></html>;
}
