/**
 * A field that picks one value from a menu: looks like an input, opens our own menu
 * (check items, submenus) instead of the browser's native select.
 */
import { cn } from "@/lib/utils";
import { ChevronDown } from "@/ui/icons";
import { MenuButton, type MenuEntry } from "@/ui/Menu";

export function Picker({
  id,
  label,
  value,
  items,
  className,
}: {
  id?: string;
  /** What is picked ("Provider"); the button is named "Provider: <value>". */
  label: string;
  /** The current choice as shown. */
  value: string;
  items: () => MenuEntry[];
  className?: string;
}) {
  return (
    <MenuButton
      id={id}
      label={`${label}: ${value}`}
      title=""
      heading={label}
      wide
      items={items}
      className={cn(
        "flex h-8 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-transparent bg-muted px-2.5 text-left text-sm outline-none",
        "transition-colors hover:border-border focus-visible:border-ring focus-visible:bg-background aria-expanded:border-border",
        // A row of Settings on a phone: what's picked, at the end of the line, as tall as a finger.
        "phone-tall:group-data-pick/row:h-10 phone-tall:group-data-pick/row:justify-end phone-tall:group-data-pick/row:bg-transparent phone-tall:group-data-pick/row:text-muted-foreground",
        // …and its ring is around that, clear of the row's note.
        "phone-tall:group-data-pick/row:relative phone-tall:group-data-pick/row:-mr-2 phone-tall:group-data-pick/row:w-auto phone-tall:group-data-pick/row:border-none phone-tall:group-data-pick/row:px-2 phone-tall:group-data-pick/row:focus-visible:after:absolute phone-tall:group-data-pick/row:focus-visible:after:inset-x-0 phone-tall:group-data-pick/row:focus-visible:after:inset-y-1.5 phone-tall:group-data-pick/row:focus-visible:after:rounded-md phone-tall:group-data-pick/row:focus-visible:after:border phone-tall:group-data-pick/row:focus-visible:after:border-ring",
        className,
      )}
    >
      <span className="min-w-0 truncate">{value}</span>
      <ChevronDown className="size-3.5 flex-none text-muted-foreground" aria-hidden />
    </MenuButton>
  );
}
