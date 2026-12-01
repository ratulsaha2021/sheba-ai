import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Hind_Siliguri } from "next/font/google";
import { LanguageProvider } from "@/features/i18n/LanguageProvider";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
// A Bangla typeface, so Bangla text does not fall back to whatever the device happens to have.
const bangla = Hind_Siliguri({ variable: "--font-bangla", subsets: ["bengali"], weight: ["400", "500", "600"] });

export const metadata: Metadata = {
  title: "Sheba AI — a Bangla voice receptionist for clinics",
  description:
    "Sheba AI answers every clinic call in natural Bangladeshi Bangla: books and reschedules appointments, answers patient questions and records every call for your front desk.",
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#fbfbfc" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} ${bangla.variable} h-full antialiased`}>
      {/* Browser extensions (e.g. Grammarly) add attributes to <body> before React hydrates. */}
      <body className="flex min-h-full flex-col" suppressHydrationWarning>
        <LanguageProvider>{children}</LanguageProvider>
      </body>
    </html>
  );
}
