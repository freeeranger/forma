/**
 * Segmented control: a few mutually exclusive options in one row (Base UI
 * RadioGroup, so arrow keys move and select, and each option is a radio).
 * Options with an icon show it and get the label as their name and tooltip.
 * A value that matches no option (mixed, unset) selects nothing.
 */
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  size = "default",
  disabled,
  className,
}: {
  value: T | symbol | null | undefined;
  options: { value: T; label: string; icon?: ReactNode }[];
  onChange: (v: T) => void;
  label: string;
  size?: "sm" | "default";
  disabled?: boolean;
  className?: string;
}) {
  const current = options.find((o) => o.value === value)?.value ?? null;
  return (
    <RadioGroup
      aria-label={label}
      value={current}
      onValueChange={(v) => onChange(v as T)}
      disabled={disabled}
      className={cn("flex min-w-0 gap-0.5 rounded-md bg-muted p-0.5", size === "sm" ? "h-6" : "h-7 phone:h-9", className)}
    >
      {options.map((o) => (
        <Radio.Root
          key={o.value}
          value={o.value}
          aria-label={o.icon ? o.label : undefined}
          title={o.icon ? o.label : undefined}
          className={cn(
            "grid min-w-0 flex-1 cursor-pointer place-items-center truncate rounded-sm px-1.5 text-muted-foreground outline-none select-none",
            size === "sm" && "text-2xs",
            "hover:text-foreground data-disabled:pointer-events-none data-disabled:opacity-50 data-checked:bg-background data-checked:text-foreground data-checked:shadow-xs",
            "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring",
          )}
        >
          {o.icon ?? o.label}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
