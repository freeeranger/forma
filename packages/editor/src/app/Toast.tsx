/** The editor's one-line messages, bottom center. Hovering or focusing one keeps it open. */
import { useEffect, useState } from "react";
import { X } from "@/ui/icons";
import { cn } from "../lib/utils";
import { useEditor } from "../state/store";
import { Button } from "../ui/button";

/** Ghost buttons on the inverted toast: same text color, a faint hover. */
const ON_DARK = "text-current hover:bg-background/15 hover:text-current";

export function Toast() {
  const toast = useEditor((s) => s.toast);
  const [visible, setVisible] = useState(false);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!toast) return;
    setVisible(true);
  }, [toast]);
  useEffect(() => {
    if (!toast || !visible || held) return;
    const t = setTimeout(() => setVisible(false), toast.action ? 6000 : 3500);
    return () => clearTimeout(t);
  }, [toast, visible, held]);
  if (!toast || !visible) return null;
  return (
    <div
      // `toast`: a test hook. Inverted colors, so it reads as a message over any canvas.
      className="toast fixed bottom-[calc(--spacing(20)+var(--below,0px))] phone:bottom-[calc(max(var(--covered,0px),var(--safe-bottom))+(--spacing(2.5)))] left-1/2 z-90 flex max-w-[min(520px,calc(100%-32px))] -translate-x-1/2 items-center gap-2 rounded-lg bg-foreground py-1.5 pr-1.5 pl-3.5 text-xs text-background shadow-overlay animate-in fade-in-0 slide-in-from-bottom-2 duration-150 motion-reduce:animate-none"
      role="status"
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <span className="min-w-0 wrap-anywhere">{toast.text}</span>
      {toast.action && (
        <Button
          variant="ghost"
          size="sm"
          className={cn(ON_DARK, "flex-none font-semibold underline underline-offset-2")}
          onClick={() => {
            setVisible(false);
            toast.action!.run();
          }}
        >
          {toast.action.label}
        </Button>
      )}
      <Button
        variant="ghost"
        size="icon-sm"
        className={cn(ON_DARK, "flex-none opacity-70 hover:opacity-100")}
        aria-label="Dismiss"
        onClick={() => setVisible(false)}
      >
        <X className="size-3.5" />
      </Button>
    </div>
  );
}
