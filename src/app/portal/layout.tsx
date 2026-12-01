import type { Metadata } from "next";
import { PortalShell } from "@/features/portal/PortalShell";

export const metadata: Metadata = { title: "Sheba AI staff portal", robots: { index: false } };

export default function PortalLayout({ children }: LayoutProps<"/portal">) {
  return <PortalShell>{children}</PortalShell>;
}
