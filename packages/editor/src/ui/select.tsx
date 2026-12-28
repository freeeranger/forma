/**
 * Select: one value from a list, in our own popup (Base UI Select) instead of the browser's menu.
 * The trigger is a combobox button; the popup opens below it, at least as wide, with the same look as
 * our menus and a check on the current item. Arrows, Home/End, type-ahead, Enter and Escape work as
 * in a native select. `data-value` on each option names its value (tests pick by it). On a phone the list is a
 * sheet at the bottom edge, named by its label.
 */
import { Select as S } from "@base-ui/react/select";
import { useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Check, ChevronDown } from "@/ui/icons";
import { MENU_BOX, MENU_ITEM, popupLayer } from "@/ui/Menu";
import { AT_BOTTOM, BOTTOM_BOX, BOTTOM_LIST, BottomHead, DIM, usePulled } from "@/ui/bottom";
import { usePhone } from "@/lib/phone";

export type SelectOption = { value: string; label: ReactNode; disabled?: boolean };

/** The look of a standalone select: a muted box that turns plain on focus, like our inputs. */
const TRIGGER =
  "group/select relative flex h-7 w-fit min-w-0 cursor-pointer items-center gap-1 rounded-md border border-transparent bg-muted pr-6 pl-2 text-left text-xs outline-none select-none " +
  "transition-colors hover:border-border focus-visible:border-ring focus-visible:bg-background data-popup-open:border-border " +
  "data-disabled:cursor-default data-disabled:opacity-50 data-[size=sm]:h-6 data-[size=sm]:text-2xs";

export function Select({
  value,
  options,
  onChange,
  label,
  placeholder,
  size = "default",
  bare,
  className,
  title,
  id,
  disabled,
  prefix,
  valueClassName,
  autoFocus,
  "data-autofocus": dialogFocus,
}: {
  /** The current value; null shows the placeholder (a mixed selection). */
  value: string | null;
  options: SelectOption[];
  onChange: (value: string) => void;
  /** Accessible name of the trigger. */
  label?: string;
  placeholder?: string;
  size?: "sm" | "default";
  /** Drop the standalone look: `className` styles the trigger by itself (the properties panel's field). */
  bare?: boolean;
  className?: string;
  title?: string;
  id?: string;
  disabled?: boolean;
  /** Shown before the value inside the trigger (a field's inline label). */
  prefix?: ReactNode;
  valueClassName?: string;
  autoFocus?: boolean;
  /** Where a dialog puts focus when it opens. */
  "data-autofocus"?: boolean;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [container, setContainer] = useState<HTMLElement>();
  const phone = usePhone();
  const pulled = usePulled(phone);
  return (
    <S.Root
      value={value}
      items={options}
      disabled={disabled}
      onValueChange={(v) => v !== null && onChange(v)}
      onOpenChange={(open) => {
        // A modal dialog hides what's outside it: a select opened from one renders in the dialog's portal.
        if (open) setContainer(trigger.current?.closest<HTMLElement>("[role=dialog]")?.parentElement ?? undefined);
      }}
    >
      <S.Trigger
        ref={trigger}
        id={id}
        data-size={size}
        aria-label={label}
        title={title}
        autoFocus={autoFocus}
        data-autofocus={dialogFocus}
        className={cn(!bare && TRIGGER, className)}
      >
        {prefix}
        <S.Value className={cn("min-w-0 flex-1 truncate data-placeholder:text-muted-foreground", valueClassName)} placeholder={placeholder}>
          {(v: string | null) => (v === null ? placeholder : (options.find((o) => o.value === v)?.label ?? v))}
        </S.Value>
        <ChevronDown className="pointer-events-none absolute top-1/2 right-1.5 size-3 -translate-y-1/2 text-muted-foreground" aria-hidden />
      </S.Trigger>
      <S.Portal container={container ?? popupLayer()}>
        {phone && <S.Backdrop {...DIM} />}
        <S.Positioner
          className={cn("isolate z-100 outline-none", AT_BOTTOM)}
          alignItemWithTrigger={false}
          sideOffset={4}
          collisionPadding={8}
        >
          <S.Popup
            ref={pulled}
            data-popup
            className={cn(
              MENU_BOX,
              "max-h-(--available-height) min-w-(--anchor-width) max-w-80 overflow-y-auto p-1 outline-none",
              "origin-(--transform-origin) transition-[opacity,scale] duration-100 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0 motion-reduce:transition-none",
              BOTTOM_BOX,
            )}
          >
            {phone && <BottomHead>{label}</BottomHead>}
            <S.List className={BOTTOM_LIST}>
              {options.map((o) => (
                <S.Item
                  key={o.value}
                  value={o.value}
                  label={typeof o.label === "string" ? o.label : undefined}
                  disabled={o.disabled}
                  data-value={o.value}
                  className={cn(MENU_ITEM, "pr-3")}
                >
                  <span className="grid w-4 flex-none place-items-center phone:order-1 phone:text-primary-text" aria-hidden>
                    <S.ItemIndicator>
                      <Check size={phone ? 18 : 14} />
                    </S.ItemIndicator>
                  </span>
                  <S.ItemText className="min-w-0 flex-1 truncate">{o.label}</S.ItemText>
                </S.Item>
              ))}
            </S.List>
          </S.Popup>
        </S.Positioner>
      </S.Portal>
    </S.Root>
  );
}
