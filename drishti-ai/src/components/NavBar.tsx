"use client";

// Two entirely different nav states, not just two extra buttons: signed
// out sees the marketing site (Home/How it works/Pricing/Privacy) plus
// Log in/Sign up; signed in sees the app (Dashboard/Upload/Settings)
// plus email + Sign out. Settings absorbs How it works/Pricing/Privacy
// as reference tabs for signed-in users -- see app/settings/page.tsx.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession, signOut } from "next-auth/react";
import ThemeToggle from "@/components/ThemeToggle";

const MARKETING_LINKS = [
  { href: "/", label: "Home" },
  { href: "/dashboard", label: "Dashboard" },
  { href: "/how-it-works", label: "How it works" },
  { href: "/dev-api", label: "API Tester" },
];

const APP_LINKS = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/upload", label: "Upload" },
  { href: "/dev-api", label: "API Tester" },
  { href: "/settings", label: "Settings" },
];

export default function NavBar() {
  const pathname = usePathname();
  const { data: session, status } = useSession();
  const isAuthed = status === "authenticated" && !!session?.user;
  const navLinks = isAuthed ? APP_LINKS : MARKETING_LINKS;

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-bg/95 backdrop-blur">
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
        <Link href={isAuthed ? "/dashboard" : "/"} className="flex items-center gap-2 text-sm font-medium text-text">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-accent-soft font-mono text-[11px] text-accent">
            DR
          </span>
          Drishti AI
        </Link>

        <nav className="hidden items-center gap-6 md:flex">
          {navLinks.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`text-sm transition hover:text-text ${
                pathname === item.href || (item.href !== "/" && pathname.startsWith(item.href))
                  ? "text-text"
                  : "text-dim"
              }`}
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="flex items-center gap-3">
          {isAuthed ? (
            <>
              <span className="hidden max-w-[160px] truncate text-sm text-dim sm:inline">
                {session.user?.email ?? session.user?.name}
              </span>
              <button
                onClick={() => signOut({ callbackUrl: "/" })}
                className="rounded-xl border border-line px-3 py-1.5 text-sm text-text transition hover:border-accent"
              >
                Sign out
              </button>
            </>
          ) : (
            <>
              <Link
                href="/login"
                className="hidden text-sm text-dim transition hover:text-text sm:inline"
              >
                Log in
              </Link>
              <Link
                href="/signup"
                className="rounded-xl bg-accent px-3 py-1.5 text-sm font-medium text-bg transition hover:opacity-90"
              >
                Sign up
              </Link>
            </>
          )}
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
