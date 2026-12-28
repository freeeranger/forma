/**
 * Forma's mark: an F with softened corners whose middle arm is a dot, in the brand's blue
 * (`--color-brand`, the same everywhere). In the app the mark stands on its own, the F in the text
 * colour; the app icon (packages/desktop/build/icon.svg) and the favicon (public/favicon.svg) put
 * it on a paper tile.
 */
import { cn } from "@/lib/utils";

export const BRAND = "Forma";
export const REPO = "https://github.com/freeeranger/forma";

/** `size-auto` opts out of buttons' icon sizing (`[&_svg:not([class*='size-'])]`); the `h-*` given wins over it. */
const OWN_SIZE = "size-auto fill-current";

/** `plain`: the dot in the F's colour too, for a mark that's only a trace. */
export function Glyph({ className, plain }: { className?: string; plain?: boolean }) {
  return (
    <svg viewBox="0 0 168 184" className={cn(OWN_SIZE, className)} aria-hidden>
      <path d="M14 0H154A14 14 0 0 1 168 14V48A14 14 0 0 1 154 62H75A7 7 0 0 0 68 69V170A14 14 0 0 1 54 184H14A14 14 0 0 1 0 170V14A14 14 0 0 1 14 0Z" />
      {/* The dot keeps the brand colour whatever colour a parent gives its icons. */}
      <path className={plain ? undefined : "fill-brand"} d="M76 109A39 39 0 1 1 154 109A39 39 0 1 1 76 109Z" />
    </svg>
  );
}

/** The name in Forma's own drawn letters, for where the app introduces itself. Labelled, so it reads as "Forma". */
export function Wordmark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 498 137" className={cn(OWN_SIZE, className)} role="img" aria-label={BRAND}>
      <path d="M0 0H20V136H0Z" />
      <path d="M0 0H74V20H0Z" />
      <path d="M0 62H62V82H0Z" />
      <path fillRule="evenodd" d="M77 86A51.5 51.5 0 1 1 180 86A51.5 51.5 0 1 1 77 86ZM97.5 86A31 31 0 1 0 159.5 86A31 31 0 1 0 97.5 86Z" />
      <path d="M193 36H213V136H193Z" />
      <path d="M193 74A38 38 0 0 1 231 36V56A18 18 0 0 0 213 74Z" />
      <path d="M230 36H243V56H230Z" />
      <path d="M254 36H274V136H254Z" />
      <path d="M254 73.5A37.5 37.5 0 0 1 329 73.5H309A17.5 17.5 0 0 0 274 73.5Z" />
      <path d="M309 72.5H329V136H309Z" />
      <path d="M309 73.5A37.5 37.5 0 0 1 384 73.5H364A17.5 17.5 0 0 0 329 73.5Z" />
      <path d="M364 72.5H384V136H364Z" />
      <path
        fillRule="evenodd"
        d="M397 86A50.5 50.5 0 1 1 498 86A50.5 50.5 0 1 1 397 86ZM417.5 86A30 30 0 1 0 477.5 86A30 30 0 1 0 417.5 86Z"
      />
      <path d="M478 35.5H498V136H478Z" />
    </svg>
  );
}

/** The mark in a box of the given size (the F in the text colour). Drawn (and hidden), so it isn't read as part of a button's name. */
export function Mark({ className }: { className?: string }) {
  return (
    <span className={cn("grid size-5.5 flex-none place-items-center text-foreground", className)} aria-hidden>
      <Glyph className="h-[82%]" />
    </span>
  );
}
