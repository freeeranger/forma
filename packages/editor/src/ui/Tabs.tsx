/**
 * Panel tabs (Base UI Tabs): one tab stop, arrow keys and Home/End move between
 * tabs and select them, as in the ARIA tabs pattern. Wraps the selected tab's
 * content, which gets a hidden heading so section headings inside (h3) sit
 * under an h2.
 */
import { Tabs as TabsPrimitive } from "@base-ui/react/tabs";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function PanelTabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
  end,
  children,
  className,
}: {
  label: string;
  tabs: { id: T; label: string }[];
  value: T;
  onChange: (t: T) => void;
  /** Extra controls at the end of the tab row (e.g. "hide panel"). */
  end?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <TabsPrimitive.Root value={value} onValueChange={(v) => onChange(v as T)} className={cn("flex min-h-0 flex-1 flex-col", className)}>
      <div className="flex flex-none items-center gap-0.5 border-b pr-1.5 pl-2">
        <TabsPrimitive.List aria-label={label} activateOnFocus className="flex h-9 min-w-0 flex-1 items-stretch gap-0.5">
          {tabs.map((t) => (
            <TabsPrimitive.Tab
              key={t.id}
              value={t.id}
              className={cn(
                "relative px-2 text-xs font-semibold text-muted-foreground outline-none hover:text-foreground",
                "after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-transparent",
                "data-active:text-foreground data-active:after:bg-primary",
                "focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring",
              )}
            >
              {t.label}
            </TabsPrimitive.Tab>
          ))}
        </TabsPrimitive.List>
        {end && <span className="flex flex-none items-center">{end}</span>}
      </div>
      <TabsPrimitive.Panel value={value} className="min-h-0 flex-1 overflow-y-auto pb-4 outline-none">
        <h2 className="sr-only">{tabs.find((t) => t.id === value)?.label}</h2>
        {children}
      </TabsPrimitive.Panel>
    </TabsPrimitive.Root>
  );
}
