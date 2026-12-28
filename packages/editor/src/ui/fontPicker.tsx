/**
 * Pick a font family from the ones on this computer (Base UI Combobox): a button showing the current one,
 * in itself, and a popup with a search field and the families, each drawn in its own letters. For code,
 * monospaced families come first. Where the browser can't list the installed fonts, any name can be typed.
 */
import { Combobox as C } from "@base-ui/react/combobox";
import { useMemo, useRef, useState } from "react";
import { CODE_FALLBACK, type FontList, installedFonts, isMonospaced, isSymbolFont, stack, UI_FALLBACK } from "@/lib/fonts";
import { cn } from "@/lib/utils";
import { Check, ChevronDown, Search } from "@/ui/icons";
import { MENU_BOX, MENU_ITEM, popupLayer } from "@/ui/Menu";

type Item = { value: string; label: string; custom?: boolean };
type Group = { key: string; label: string; items: Item[] };

const SYSTEM = { ui: "System font", code: "System monospace" } as const;

export function FontPicker({
  value,
  onChange,
  kind,
  label,
  id,
  className,
}: {
  /** The family; null is the system's. */
  value: string | null;
  onChange: (family: string | null) => void;
  /** Code puts monospaced families first, and falls back to a monospaced font. */
  kind: "ui" | "code";
  /** Accessible name of the button. */
  label: string;
  id?: string;
  className?: string;
}) {
  const [list, setList] = useState<FontList | null>(null);
  const [query, setQuery] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const [container, setContainer] = useState<HTMLElement>();
  const fallback = kind === "code" ? CODE_FALLBACK : UI_FALLBACK;
  const current: Item = value ? { value, label: value } : { value: "", label: SYSTEM[kind] };

  const groups = useMemo<Group[]>(() => {
    const families = list?.families ?? [];
    const top: Item[] = [{ value: "", label: SYSTEM[kind] }];
    // A family that isn't installed (any more) still shows, so it can be seen and picked again.
    if (value && list && !families.includes(value)) top.push({ value, label: value });
    const q = query.trim();
    if (list?.partial && q && !families.some((f) => f.toLowerCase() === q.toLowerCase()) && q !== value)
      top.unshift({ value: q, label: q, custom: true });
    const item = (f: string): Item => ({ value: f, label: f });
    if (kind === "code") {
      const mono = families.filter(isMonospaced);
      const rest = families.filter((f) => !isMonospaced(f));
      return [
        { key: "top", label: "", items: top },
        { key: "mono", label: "Monospaced", items: mono.map(item) },
        { key: "rest", label: "Other fonts", items: rest.map(item) },
      ];
    }
    return [
      { key: "top", label: "", items: top },
      { key: "all", label: list?.partial ? "Found on this computer" : "Installed fonts", items: families.map(item) },
    ];
  }, [list, query, value, kind]);

  return (
    <C.Root
      items={groups}
      value={current}
      inputValue={query}
      onInputValueChange={setQuery}
      itemToStringLabel={(i: Item) => i.label}
      isItemEqualToValue={(a: Item, b: Item) => a.value === b.value}
      filter={(i: Item, q: string) => !!i.custom || i.label.toLowerCase().includes(q.trim().toLowerCase())}
      onValueChange={(i: Item | null) => i && onChange(i.value || null)}
      onOpenChange={(open) => {
        if (!open) return;
        setQuery("");
        // A modal dialog hides what's outside it: the popup renders in the dialog's portal.
        setContainer(trigger.current?.closest<HTMLElement>("[role=dialog]")?.parentElement ?? undefined);
        // Listed when first opened (a browser may ask first: the click is what lets it).
        void installedFonts().then(setList);
      }}
    >
      <C.Trigger
        ref={trigger}
        id={id}
        aria-label={label}
        className={cn(
          "font-picker group/select relative flex h-8 w-full min-w-0 cursor-pointer items-center rounded-md border border-transparent bg-muted pr-7 pl-2.5 text-left text-sm outline-none select-none",
          "transition-colors hover:border-border focus-visible:border-ring focus-visible:bg-background data-popup-open:border-border",
          className,
        )}
      >
        <span className="min-w-0 flex-1 truncate" style={{ fontFamily: value && !isSymbolFont(value) ? stack(value, fallback) : fallback }}>
          {current.label}
        </span>
        <ChevronDown className="pointer-events-none absolute top-1/2 right-2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
      </C.Trigger>
      <C.Portal container={container ?? popupLayer()}>
        <C.Positioner className="isolate z-100 outline-none" align="start" sideOffset={4} collisionPadding={8}>
          <C.Popup
            data-popup
            aria-label={label}
            className={cn(
              MENU_BOX,
              "flex max-h-[min(var(--available-height),26rem)] w-(--anchor-width) min-w-64 flex-col overflow-hidden outline-none",
              "origin-(--transform-origin) transition-[opacity,scale] duration-100 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0 motion-reduce:transition-none",
            )}
          >
            <div className="flex flex-none items-center gap-2 border-b px-2.5">
              <Search className="size-3.5 flex-none text-muted-foreground" aria-hidden />
              <C.Input
                placeholder={list?.partial ? "Search, or type a font's name" : "Search fonts"}
                className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
            {!list ? (
              <p className="m-0 px-3 py-6 text-center text-muted-foreground">Loading fonts…</p>
            ) : (
              <>
                <C.Empty>
                  <p className="m-0 px-3 py-6 text-center text-muted-foreground">No fonts match “{query.trim()}”</p>
                </C.Empty>
                <C.List className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-1 scroll-py-1 empty:hidden">
                  {(group: Group) => (
                    <C.Group key={group.key} items={group.items} className="not-first:mt-1">
                      {group.label && (
                        <C.GroupLabel className="px-2 pt-2 pb-1 text-2xs font-medium text-muted-foreground select-none">
                          {group.label}
                        </C.GroupLabel>
                      )}
                      <C.Collection>
                        {(item: Item) => (
                          <C.Item
                            key={`${group.key}:${item.value}:${item.custom ? "+" : ""}`}
                            value={item}
                            data-value={item.value}
                            // Off-screen rows skip layout and paint: hundreds of fonts open quickly.
                            className={cn(MENU_ITEM, "pr-3 [contain-intrinsic-size:auto_28px] [content-visibility:auto]")}
                          >
                            <span className="grid w-4 flex-none place-items-center" aria-hidden>
                              <C.ItemIndicator>
                                <Check size={14} />
                              </C.ItemIndicator>
                            </span>
                            {item.custom ? (
                              <span className="min-w-0 flex-1 truncate">
                                Use “<span style={{ fontFamily: stack(item.value, fallback) }}>{item.label}</span>”
                              </span>
                            ) : (
                              <span
                                className="min-w-0 flex-1 truncate text-sm"
                                style={{ fontFamily: item.value && !isSymbolFont(item.value) ? stack(item.value, fallback) : fallback }}
                              >
                                {item.label}
                              </span>
                            )}
                          </C.Item>
                        )}
                      </C.Collection>
                    </C.Group>
                  )}
                </C.List>
              </>
            )}
            {list?.partial && (
              <p className="m-0 flex-none border-t px-3 py-2 text-2xs/relaxed text-muted-foreground">
                This browser can't list every installed font. Type a font's name to use it.
              </p>
            )}
          </C.Popup>
        </C.Positioner>
      </C.Portal>
    </C.Root>
  );
}
