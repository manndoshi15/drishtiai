"use client";

// Shared light/dark toggle -- lives in NavBar (visible on every page,
// signed in or not) and is reused as-is inside Settings > Profile's
// Appearance section, so there's exactly one implementation instead of
// two drifting copies. Icon-only sun/moon pill, sized for a nav bar;
// pass a bit more visual weight via className from a page-level context
// like Settings if needed.
import React from "react";
import { useTheme } from "next-themes";
import { Sun, Moon } from "lucide-react";

export default function ThemeToggle({ className = "" }: { className?: string }) {
  const { theme, setTheme } = useTheme();
  // next-themes only knows the real theme after mount (it reads
  // localStorage client-side); rendering the toggle before that would
  // either guess wrong or mismatch the server-rendered markup. Read via
  // useSyncExternalStore rather than a setState-in-effect (same pattern
  // as components/ui/eye-tracking.tsx's isMounted) -- subscribe is a
  // permanent no-op since there's nothing to actually subscribe to,
  // this is purely the standard way to read "past first client render".
  const mounted = React.useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

  const isDark = mounted && theme === "dark";

  return (
    <button
      type="button"
      disabled={!mounted}
      onClick={() => setTheme(isDark ? "light" : "dark")}
      aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
      title={isDark ? "Switch to light mode" : "Switch to dark mode"}
      className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line bg-panel text-dim transition hover:border-accent hover:text-accent disabled:opacity-0 ${className}`}
    >
      {isDark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
    </button>
  );
}
