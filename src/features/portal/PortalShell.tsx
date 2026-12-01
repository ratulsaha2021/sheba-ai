"use client";

import type { Session } from "@supabase/supabase-js";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";

const NAV = [
  { href: "/portal", label: "Calls" },
  { href: "/portal/appointments", label: "Appointments" },
  { href: "/portal/callbacks", label: "Callbacks" },
  { href: "/portal/data-model", label: "Data model" },
];

/**
 * Wraps every portal page: sends signed-out visitors to the login page and renders the navigation.
 * This is a convenience, not the security boundary - the data itself is protected by row-level
 * security in the database, so a signed-out browser gets no rows even if it skipped this check.
 */
export function PortalShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const isLogin = pathname === "/portal/login";

  useEffect(() => {
    const supabase = supabaseBrowser();
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (session === null && !isLogin) router.replace("/portal/login");
    if (session && isLogin) router.replace("/portal");
  }, [session, isLogin, router]);

  if (isLogin) return <>{children}</>;
  if (!session) {
    return <div className="grid flex-1 place-items-center text-sm text-muted">Loading the portal…</div>;
  }

  return (
    <div className="flex flex-1 flex-col bg-surface/60">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href="/portal" className="flex items-center gap-2 font-semibold tracking-tight">
            <span className="grid h-7 w-7 place-items-center rounded-full bg-ink text-xs text-white">S</span>
            <span>Sheba AI</span>
            <span className="hidden font-normal text-muted sm:inline">· Dhaka Dental Care</span>
          </Link>
          <div className="flex items-center gap-3 text-sm">
            <span className="hidden text-muted sm:inline">{session.user.email}</span>
            <button type="button" className="btn-secondary !px-3 !py-1.5" onClick={() => void supabaseBrowser().auth.signOut()}>
              Sign out
            </button>
          </div>
        </div>
        <nav className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-2 sm:px-4" aria-label="Portal">
          {NAV.map((item) => {
            const active = item.href === "/portal" ? pathname === "/portal" || pathname.startsWith("/portal/calls") : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`whitespace-nowrap border-b-2 px-3 py-2.5 text-sm transition ${active ? "border-ink font-medium text-ink" : "border-transparent text-muted hover:text-ink"}`}
              >
                {item.label}
              </Link>
            );
          })}
          <Link href="/" className="ml-auto whitespace-nowrap px-3 py-2.5 text-sm text-muted hover:text-ink">
            ← Landing page
          </Link>
        </nav>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}

export function StatusBadge({ status, label, styles }: { status: string; label: Record<string, string>; styles: Record<string, string> }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${styles[status] ?? "bg-zinc-100 text-zinc-700 ring-zinc-200"}`}>
      {label[status] ?? status}
    </span>
  );
}
