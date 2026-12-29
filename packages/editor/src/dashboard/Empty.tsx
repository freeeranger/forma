import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Nothing to show: faint placeholder designs where they'd be (cards or rows, as the view is set; `phone`: its own rows),
 * fading out, and the message under them. Without a `layout` only that: where a phone's keyboard leaves no room.
 */
export function Empty({
  layout,
  title,
  text,
  children,
}: {
  layout?: "grid" | "list" | "phone";
  title: string;
  text?: string;
  children?: ReactNode;
}) {
  const bar = "rounded-sm bg-muted";
  const ghosts =
    layout === "phone" ? (
      <div className="flex flex-col gap-4 phone-wide:h-18">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex items-center gap-3.5">
            <div className="size-14 flex-none rounded-xl border bg-canvas" />
            <div className="flex flex-1 flex-col gap-2">
              <div className={cn(bar, "h-2.5 w-3/5")} />
              <div className={cn(bar, "h-2 w-2/5")} />
            </div>
          </div>
        ))}
      </div>
    ) : layout === "list" ? (
      <div className="flex flex-col gap-1 pt-7">
        {[0, 1, 2].map((i) => (
          <div key={i} className="grid h-14 grid-cols-[64px_minmax(0,2fr)_minmax(0,3fr)_144px] items-center gap-4 px-2">
            <div className="aspect-4/3 w-16 rounded-sm border bg-canvas" />
            <div className={cn(bar, "h-2.5 w-3/5")} />
            <div className={cn(bar, "h-2 w-2/5")} />
            <div className={cn(bar, "h-2 w-1/2")} />
          </div>
        ))}
      </div>
    ) : (
      // One row of cards, however many fit (later rows are 0 high).
      <div className="grid auto-rows-0 grid-cols-[repeat(auto-fill,minmax(200px,1fr))] grid-rows-[auto] gap-x-4 overflow-hidden">
        {Array.from({ length: 12 }, (_, i) => (
          <div key={i} className="flex min-w-0 flex-col gap-2 overflow-hidden">
            <div className="aspect-4/3 rounded-lg border bg-canvas" />
            <div className="flex flex-col gap-1.5 px-0.5 pt-0.5 pb-1">
              <div className={cn(bar, "h-2.5 w-3/5")} />
              <div className={cn(bar, "h-2 w-2/5")} />
            </div>
          </div>
        ))}
      </div>
    );
  return (
    <div className="start-empty flex flex-col">
      {layout && (
        <div className="pointer-events-none mask-b-from-0% mask-b-to-100% opacity-80 select-none" aria-hidden>
          {ghosts}
        </div>
      )}
      <div className="mt-6 flex flex-col items-center gap-1 text-center text-sm">
        <p className="m-0 font-semibold">{title}</p>
        {text && <p className="m-0 max-w-[46ch] text-muted-foreground">{text}</p>}
        {children}
      </div>
    </div>
  );
}
