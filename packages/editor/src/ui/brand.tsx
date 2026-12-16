/**
 * Forma's mark: an F whose round counter sits on the inner corner, so its last quarter is the middle arm.
 * One path; the circle is cut out of the F (evenodd). The same drawing is the app icon
 * (packages/desktop/build/icon.svg) and the favicon (public/favicon.svg).
 */
import { cn } from "@/lib/utils";

export const BRAND = "Forma";

/** `size-auto` opts out of buttons' icon sizing (`[&_svg:not([class*='size-'])]`); the `h-*` given wins over it. */
const OWN_SIZE = "size-auto fill-current";

export function Glyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 168 184" className={cn(OWN_SIZE, className)} aria-hidden>
      <path fillRule="evenodd" d="M0 0H168V62H68V184H0ZM20 62A48 48 0 1 1 116 62A48 48 0 1 1 20 62Z" />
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

/** The mark on its tile, coloured as in the app icon. Drawn (and hidden), so it isn't read as part of a button's name. */
export function Mark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "grid size-5.5 flex-none place-items-center rounded-[7px] bg-linear-to-b from-[#3391f5] to-[#0a5fcb] text-white shadow-[inset_0_0_0_1px_rgb(255_255_255/0.12),0_1px_2px_rgb(0_0_0/0.25)]",
        className,
      )}
      aria-hidden
    >
      {/* fill-white, not the inherited colour: a button that tints its icons must not tint the mark. */}
      <Glyph className="h-[55%] translate-x-[4%] fill-white" />
    </span>
  );
}
