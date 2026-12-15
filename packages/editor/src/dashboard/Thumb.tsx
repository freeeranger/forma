/**
 * A design's first frame, rendered by the server as a script-free page sized to this box (the hosted
 * dashboard's cards, the desktop start page). The sandbox has no allow-scripts; allow-same-origin keeps
 * cookies on the design's image requests and lets us read which page loaded.
 */
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

export function Thumb({
  name,
  src: srcFor,
  className,
  compact,
}: {
  name: string;
  src: (w: number, h: number) => string;
  className?: string;
  /** Too small for words: an empty design is just the dashed outline. */
  compact?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  // "none": the server answered with something else (an error): show the bare canvas.
  const [loaded, setLoaded] = useState<{ src: string; kind: "frame" | "empty" | "none" } | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let first = true;
    const ro = new ResizeObserver(([e]) => {
      const next = { w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) };
      if (!next.w || !next.h) return;
      clearTimeout(timer);
      // Each new size reloads the preview: wait until a window resize settles.
      timer = setTimeout(() => setSize((s) => (s?.w === next.w && s.h === next.h ? s : next)), first ? 0 : 250);
      first = false;
    });
    ro.observe(box.current!);
    return () => {
      ro.disconnect();
      clearTimeout(timer);
    };
  }, []);
  const src = size && srcFor(size.w, size.h);
  const kind = loaded?.src === src ? loaded.kind : null;
  return (
    <div className={cn("relative overflow-hidden bg-canvas", className)} ref={box} aria-hidden="true">
      {kind === "empty" && (
        <span
          className={cn(
            "dash-empty absolute inset-x-[22%] inset-y-[18%] grid place-items-center border-[1.5px] border-dashed border-muted-foreground/45 text-center text-xs text-muted-foreground",
            compact ? "rounded-xs" : "rounded-md",
          )}
        >
          {!compact && "No frames yet"}
        </span>
      )}
      {src && (
        <iframe
          key={src}
          src={src}
          title={`${name} preview`}
          sandbox="allow-same-origin"
          loading="lazy"
          tabIndex={-1}
          aria-hidden="true"
          // color-scheme matches the thumbnail page's (unset) one, so the iframe stays transparent in dark mode.
          className={cn(
            "pointer-events-none absolute inset-0 block size-full border-0 opacity-0 transition-opacity duration-200 [color-scheme:normal]",
            kind === "frame" && "is-ready opacity-100",
          )}
          onLoad={(e) => {
            let page: string | null | undefined;
            try {
              page = e.currentTarget.contentDocument?.querySelector('meta[name="design-thumbnail"]')?.getAttribute("content");
            } catch {
              // not readable: show the bare canvas
            }
            setLoaded({ src, kind: page === "frame" || page === "empty" ? page : "none" });
          }}
        />
      )}
    </div>
  );
}
