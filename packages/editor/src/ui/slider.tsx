/**
 * Slider: one value on a track, dragged, clicked or moved with the arrow keys, Home and End (Base UI Slider).
 * The thumb is labelled by `label`; `onValueCommitted` fires once the value settles (on release, or per key press).
 */
import { Slider as S } from "@base-ui/react/slider";
import { cn } from "@/lib/utils";

export function Slider({
  label,
  valueText,
  className,
  ...props
}: Omit<S.Root.Props<number>, "children"> & {
  label: string /** What a screen reader says for a value. */;
  valueText?: (value: number) => string;
}) {
  return (
    <S.Root className={cn("relative w-full touch-none", className)} {...props}>
      <S.Control className="relative flex h-5 w-full cursor-pointer items-center select-none phone:before:absolute phone:before:-inset-x-1.5 phone:before:-inset-y-2 data-disabled:cursor-default data-disabled:opacity-50">
        <S.Track className="relative h-1 w-full rounded-full bg-foreground/12">
          <S.Indicator className="rounded-full bg-primary" />
          <S.Thumb
            aria-label={label}
            getAriaValueText={valueText && ((_text, value) => valueText(value))}
            className={cn(
              "size-4 rounded-full border border-black/10 bg-white shadow-[0_1px_3px_rgb(0_0_0/0.3)] outline-none",
              "transition-[box-shadow,scale] duration-100 data-dragging:scale-110 motion-reduce:transition-none",
              "focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring",
            )}
          />
        </S.Track>
      </S.Control>
    </S.Root>
  );
}
