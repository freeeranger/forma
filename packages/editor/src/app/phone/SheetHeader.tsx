/** The top row of a phone's sheet: what it is, and its buttons. */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";

export function SheetHeader({ title, start, children }: { title: ReactNode; start?: ReactNode; children?: ReactNode }) {
  return (
    <div className={cn("flex h-11 items-center gap-0.5 pr-1.5", start ? "pl-1.5" : "pl-3.5")}>
      {start}
      <h2 className="mr-auto min-w-0 truncate text-sm font-semibold">{title}</h2>
      {children}
    </div>
  );
}

export function SheetIconButton({
  label,
  onClick,
  pressed,
  className,
  children,
}: {
  label: string;
  onClick: () => void;
  pressed?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Button variant="ghost" size="icon-lg" className={className} aria-label={label} aria-pressed={pressed} onClick={onClick}>
      {children}
    </Button>
  );
}
