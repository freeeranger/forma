/** `cn`: join class names and let later Tailwind classes win over earlier ones (shadcn's helper). */
import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// The editor's extra type sizes (text-2xs, text-3xs, and code's own: text-code) are font sizes, not colors.
const twMerge = extendTailwindMerge({ extend: { theme: { text: ["3xs", "2xs", "code"] } } });

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
