"use client";

// Wraps next-themes so RootLayout (a server component) can still hand
// every page a light/dark toggle. attribute="data-theme" matches
// globals.css's :root (light) / [data-theme="dark"] override split.
// Light is the default/primary look now -- it's the warm cream-and-amber
// palette adapted from the reference UI-kit board -- with dark available
// as an explicit override via the toggle in NavBar (and Settings >
// Profile), not OS-detected (enableSystem stays false).
import { ThemeProvider as NextThemesProvider } from "next-themes";

export default function ThemeProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextThemesProvider attribute="data-theme" defaultTheme="light" enableSystem={false}>
      {children}
    </NextThemesProvider>
  );
}
