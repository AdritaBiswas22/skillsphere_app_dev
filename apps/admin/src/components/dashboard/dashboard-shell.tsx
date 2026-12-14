"use client";

import { LayoutDashboard, Loader2, LogOut, Menu, Scale, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { AdminUser } from "@/lib/auth/auth-client";
import { getAuthClient, useAuthState } from "@/lib/auth/browser-auth";
import { cn } from "@/lib/utils";

// Overview button and Disputes button
// The menu has two entries
export const NAV_ITEMS = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/disputes", label: "Disputes", icon: Scale },
] as const;

/** The name to show: the profile's display name, else the full name, else the email. */
export function adminName(user: AdminUser): string {
  return user.displayName ?? user.fullName ?? user.email;
}

export function DashboardShell({ children }: { children: ReactNode }) {
  const auth = useAuthState();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  // Close the phone menu with Escape (and when a link is chosen, below).
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  if (auth.status !== "signed-in") return null;
  const { user } = auth;

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    // The auth gate sends the browser to the login page once the state changes.
    await getAuthClient().signOut();
  }

  return (
    <div className="flex min-h-full flex-1 flex-col md:flex-row">
      <aside className="bg-sidebar text-sidebar-foreground border-sidebar-border md:flex md:w-60 md:shrink-0 md:flex-col md:border-r">
        <div className="flex h-14 items-center justify-between px-4">
          <span className="font-heading font-semibold">SkillSphere Admin</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="md:hidden"
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            aria-controls="dashboard-nav"
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? <X /> : <Menu />}
          </Button>
        </div>
        <nav
          id="dashboard-nav"
          aria-label="Dashboard"
          className={cn(
            "flex-col gap-1 px-2 pb-3 md:flex md:flex-1",
            menuOpen ? "flex" : "hidden",
          )}
        >
          {/* Make one link for each entry */}
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const current = pathname === href;
            // A dispute's own page belongs to the Disputes section.
            const active =
              current || (href !== "/" && pathname.startsWith(`${href}/`));
            return (
              <Link
                key={href}
                // On click: open this page
                href={href}
                aria-current={current ? "page" : active ? "true" : undefined}
                onClick={() => setMenuOpen(false)}
                className={cn(
                  "flex items-center gap-2 rounded-lg px-3 py-2 text-sm",
                  active
                    ? "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
                    : "hover:bg-sidebar-accent/60",
                )}
              >
                <Icon className="size-4" aria-hidden />
                {label}
              </Link>
            );
          })}
          <Button
            type="button"
            variant="ghost"
            className="mt-2 justify-start gap-2 px-3 md:mt-auto"
            onClick={() => void signOut()}
            disabled={signingOut}
          >
            {signingOut ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <LogOut className="size-4" aria-hidden />
            )}
            {signingOut ? "Signing out…" : "Sign out"}
          </Button>
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-end gap-3 border-b px-4 md:px-6">
          <div className="min-w-0 text-right">
            <p
              className="truncate text-sm font-medium"
              data-testid="admin-name"
            >
              {adminName(user)}
            </p>
            <p
              className="text-muted-foreground truncate text-xs"
              data-testid="admin-email"
            >
              {user.email}
            </p>
          </div>
          <Badge variant="secondary">Admin</Badge>
        </header>
        <main className="flex-1 p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
