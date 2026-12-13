/** A running plugin: its UI in a sandboxed frame, floating over the canvas. */
import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { apiUrl } from "../lib/api";
import { cn } from "../lib/utils";
import { Button } from "../ui/button";
import { useEditor } from "../state/store";
import { handlePluginMessage } from "./bridge";

export function PluginPanel() {
  const plugin = useEditor((s) => s.plugin);
  const frame = useRef<HTMLIFrameElement>(null);
  const [size, setSize] = useState({ w: 320, h: 420 });
  const revealShown = useEditor((s) => !s.panels.right && !s.commentsOpen);

  useEffect(() => {
    if (plugin) setSize({ w: plugin.width ?? 320, h: plugin.height ?? 420 });
  }, [plugin]);

  useEffect(() => {
    if (!plugin) return;
    const host = {
      resize: (w: number, h: number) => setSize({ w: Math.min(800, Math.max(200, w)), h: Math.min(900, Math.max(120, h)) }),
      close: () => useEditor.getState().set({ plugin: null }),
    };
    const onMessage = (e: MessageEvent) => {
      // Only the plugin's own frame may call the API (its origin is opaque, so check the window).
      if (e.source !== frame.current?.contentWindow) return;
      handlePluginMessage(e.source as Window, e.data, host);
    };
    window.addEventListener("message", onMessage);
    const post = (event: string) => frame.current?.contentWindow?.postMessage({ source: "design", event }, "*");
    let last = useEditor.getState().selection;
    let lastVersion = useEditor.getState().version;
    const unsub = useEditor.subscribe((s) => {
      if (s.selection !== last) {
        last = s.selection;
        post("selectionchange");
      }
      if (s.version !== lastVersion) {
        lastVersion = s.version;
        post("documentchange");
      }
    });
    return () => {
      window.removeEventListener("message", onMessage);
      unsub();
    };
  }, [plugin]);

  if (!plugin) return null;
  return (
    // `plugin-panel`: a test hook. Below the "Show right panel" button when that's there.
    <section
      className={cn(
        "plugin-panel absolute right-3 z-30 flex flex-col overflow-hidden rounded-xl bg-background shadow-overlay",
        revealShown ? "top-13" : "top-3",
      )}
      aria-label={`Plugin: ${plugin.name}`}
      style={{ width: size.w }}
    >
      <header className="flex h-9 flex-none items-center gap-1 border-b pr-1.5 pl-3">
        <h2 className="flex-1 truncate text-xs font-semibold">{plugin.name}</h2>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Close plugin"
          title="Close plugin"
          onClick={() => useEditor.getState().set({ plugin: null })}
        >
          <X className="size-3.5" />
        </Button>
      </header>
      {/* No allow-same-origin: the plugin can't touch the editor, cookies or the server, only the message API. */}
      <iframe
        ref={frame}
        title={plugin.name}
        sandbox="allow-scripts allow-forms"
        src={apiUrl(`/plugins/${plugin.id}/${plugin.main}`)}
        className="w-full border-0 bg-background scheme-normal"
        style={{ height: size.h }}
      />
    </section>
  );
}
