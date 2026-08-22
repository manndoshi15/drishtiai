import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

// Standard shadcn/ui helper -- merges conditional className lists and
// resolves conflicting Tailwind utility classes (e.g. "p-2 p-4" -> "p-4").
// Every shadcn component assumes this exists at "@/lib/utils".
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
