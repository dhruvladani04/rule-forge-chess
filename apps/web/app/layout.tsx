import type { ReactNode } from "react";
import { t } from "@rf/ui";
import "./globals.css";

export const metadata = { title: t("app.name"), description: t("home.tagline") };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
