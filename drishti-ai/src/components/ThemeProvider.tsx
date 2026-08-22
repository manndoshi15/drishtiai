"use client";

// Wraps next-themes so RootLayout (a server component) can still hand
// every page a light/dark toggle. attribute="data-theme" matches
// globals.css's [data-theme="light"] override block; dark is the
// original/default look (see globals.css's palette comment), so
// defaultTheme stays "dark" rather than following the OS preference --
// this is an explicit two-way toggle (Settings > Profile), not a
// system-detected theme.
import { ThemeProvider as NextThemesProvider } from "next-themes";

export default function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemesProvider attribute="data-theme" defaultTheme="dark" enableSystem={false}>
      {children}
    </NextThemesProvider>
  );
}
