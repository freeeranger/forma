/**
 * Suggestions under a text input (Base UI Autocomplete), in place of the browser's <datalist> popup:
 * the same look as our menus. Typing filters the list; clicking the input or ArrowDown opens it,
 * and with the value unchanged it shows every suggestion. Picking one calls `onPick`.
 */
import { Autocomplete as A } from "@base-ui/react/autocomplete";
import { useState, type ReactElement, type RefObject } from "react";
import { cn } from "@/lib/utils";
import { MENU_BOX, MENU_ITEM, popupLayer } from "@/ui/Menu";

export function Suggest({
  items,
  words,
  value,
  unchanged,
  onValueChange,
  onPick,
  anchor,
  children,
}: {
  items: string[];
  /** What else finds an item: every word typed has to be in it, or in the item. */
  words?: (item: string) => string;
  /** What the input holds. */
  value: string;
  /** The saved value: while the input holds it, every suggestion shows. */
  unchanged: string;
  onValueChange: (value: string) => void;
  onPick: (value: string) => void;
  /** The box the list lines up with (the whole field, not just the input). */
  anchor?: RefObject<HTMLElement | null>;
  /** The input. */
  children: ReactElement;
}) {
  const [container, setContainer] = useState<HTMLElement>();
  const found = (item: string, query: string) => {
    const text = `${item} ${words?.(item) ?? ""}`.toLowerCase();
    return query
      .toLowerCase()
      .split(/\s+/)
      .every((w) => text.includes(w));
  };
  // Names that start with what's typed come first.
  const q = value.toLowerCase();
  const ranked =
    q && value !== unchanged ? [...items].sort((a, b) => +!a.toLowerCase().startsWith(q) - +!b.toLowerCase().startsWith(q)) : items;
  return (
    <A.Root
      items={ranked}
      value={value}
      openOnInputClick
      filter={(item: string, query: string) => !query || query === unchanged || found(item, query)}
      // A modal dialog hides what's outside it: the list renders beside the dialog, in its portal.
      onOpenChange={(open) => open && setContainer(anchor?.current?.closest<HTMLElement>("[role=dialog]")?.parentElement ?? undefined)}
      onValueChange={(v, details) => (details.reason === "item-press" ? onPick(v) : onValueChange(v))}
    >
      <A.Input render={children} />
      <A.Portal container={container ?? popupLayer()}>
        <A.Positioner className="isolate z-100 outline-none" anchor={anchor} sideOffset={4} collisionPadding={8}>
          <A.Popup
            className={cn(
              MENU_BOX,
              "max-h-[min(var(--available-height),18rem)] min-w-(--anchor-width) max-w-80 overflow-y-auto p-1 outline-none",
              // Nothing matches what's typed: no empty box.
              "not-has-[[role=option]]:hidden",
            )}
          >
            <A.List>
              {(item: string) => (
                <A.Item
                  key={item}
                  value={item}
                  className={cn(MENU_ITEM, "block truncate [contain-intrinsic-size:auto_28px] [content-visibility:auto]")}
                >
                  {item}
                </A.Item>
              )}
            </A.List>
          </A.Popup>
        </A.Positioner>
      </A.Portal>
    </A.Root>
  );
}
