/**
 * Preview on a phone: the frame as a page on this very screen, edge to edge, with its own background behind the
 * status bar. A narrow frame is laid out for this phone's width; a wide one is shown whole, or laid out for the
 * phone too. What's left of the interface is one small bar.
 */
import { useState } from "react";
import { frameInfo, pageOf } from "@forma/core";
import { ArrowLeft, MessageSquare, Monitor, Smartphone, X } from "@/ui/icons";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";
import { showLayer } from "../../commands/editing";
import { cssToHex } from "../../commands/eyedropper";
import { Dialog } from "../../dialogs/Dialog";
import { useStatusBar } from "../../lib/appearance";
import { goBack } from "../../lib/back";
import { closePreview, pageHtml, usePlayer } from "../../panels/preview/PreviewDialog";
import { doc } from "../../state/doc";
import { goToPage } from "../../state/page";
import { useEditor } from "../../state/store";

/** A frame up to this wide is a phone's. */
const NARROW = 500;
const ICON = "size-10 rounded-full [&_svg:not([class*='size-'])]:size-5";

/** The color at the top of the page: what goes behind the status bar. */
function topColor(d: Document | null | undefined): string {
  for (let el = d?.elementFromPoint(d.documentElement.clientWidth / 2, 2) ?? null; el; el = el.parentElement) {
    const c = cssToHex(d!.defaultView!.getComputedStyle(el).backgroundColor);
    if (c?.length === 7) return c;
  }
  return "#ffffff";
}

export function PhonePreview() {
  const { frame, iframe, onLoad, anim, back } = usePlayer();
  const [top, setTop] = useState("#ffffff");
  const [fitted, setFitted] = useState(false);
  useStatusBar(top);

  const own = frame ? (frameInfo(doc, frame).width ?? 1440) : 390;
  const wide = own > NARROW;
  // At its own width, made smaller until it fits.
  const scale = wide && !fitted ? innerWidth / own : 1;

  const comment = () => {
    if (!frame) return closePreview();
    closePreview();
    const page = pageOf(doc, frame);
    if (page) goToPage(page);
    useEditor.getState().set({ commentsOpen: true });
    setTimeout(() => showLayer(frame), 60);
  };

  return (
    <Dialog title="Preview" onClose={closePreview} variant="fullscreen" className="preview">
      <div className="relative flex min-h-0 flex-1 flex-col pt-(--safe-top)" style={{ background: top }}>
        {frame ? (
          <div className={cn("relative min-h-0 flex-1 overflow-hidden", anim)} key={frame}>
            <iframe
              ref={iframe}
              className="block origin-top-left border-0"
              style={{ width: `${100 / scale}%`, height: `${100 / scale}%`, transform: scale === 1 ? undefined : `scale(${scale})` }}
              title="Frame preview"
              srcDoc={pageHtml(frame)}
              onLoad={() => {
                onLoad();
                setTop(topColor(iframe.current?.contentDocument));
              }}
            />
          </div>
        ) : (
          <p className="m-auto text-neutral-600">That frame no longer exists.</p>
        )}
        <div
          className="absolute bottom-[calc(var(--safe-bottom)+(--spacing(4)))] left-1/2 flex -translate-x-1/2 gap-0.5 rounded-full bg-popover p-1 text-popover-foreground shadow-overlay"
          role="toolbar"
          aria-label="Preview"
        >
          {back && (
            <Button variant="ghost" className={ICON} aria-label="Back" onClick={back}>
              <ArrowLeft />
            </Button>
          )}
          <Button variant="ghost" className={ICON} aria-label="Close preview" data-autofocus onClick={goBack}>
            <X />
          </Button>
          {wide && (
            <Button
              variant="ghost"
              className={ICON}
              aria-label={fitted ? "Show the whole page" : "Fit it to this phone"}
              onClick={() => setFitted(!fitted)}
            >
              {fitted ? <Monitor /> : <Smartphone />}
            </Button>
          )}
          <Button variant="ghost" className={ICON} aria-label="Comment" onClick={comment}>
            <MessageSquare />
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
