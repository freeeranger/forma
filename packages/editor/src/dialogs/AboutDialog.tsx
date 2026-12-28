/** About Forma (the desktop app's menus): the mark, the name, and which version this is. */
import { useEffect, useState } from "react";
import { desktop } from "@/lib/desktop";
import { useEditor } from "../state/store";
import { BRAND, Glyph, REPO, Wordmark } from "@/ui/brand";
import { Button } from "@/ui/button";
import { Check, Copy } from "@/ui/icons";
import { Dialog } from "./Dialog";

/** "0.3.2-dev.14+663ded3" reads "0.3.2-dev.14", built from 663ded3. */
function parts(v: string) {
  const [release, build] = v.split("+");
  return { release, build };
}

export function AboutDialog() {
  const close = () => useEditor.getState().set({ dialog: null });
  const [version, setVersion] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => void desktop?.version().then(setVersion), []);
  const { release, build } = parts(version);
  const copy = () => {
    if (!version) return;
    void navigator.clipboard.writeText(`${BRAND} ${version}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <Dialog title={`About ${BRAND}`} onClose={close} variant="compact" className="about-dialog">
      <div className="flex flex-col items-center px-6 pt-9 pb-6">
        <Glyph className="h-11 text-foreground" />
        <Wordmark className="mt-5 h-4 text-foreground" />
        <p className="m-0 mt-3 h-4 text-muted-foreground tabular-nums select-text">
          {version && (
            <>
              Version {release}
              {build && <span className="text-muted-foreground/70"> ({build})</span>}
            </>
          )}
        </p>
        <Button variant="ghost" size="sm" className="mt-2 text-muted-foreground" onClick={copy}>
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          {copied ? "Copied" : "Copy version"}
        </Button>
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-border px-2.5 py-2 text-muted-foreground">
        <Button variant="ghost" size="sm" onClick={() => void window.open(`${REPO}/blob/main/LICENSE`, "_blank")}>
          Apache License 2.0
        </Button>
        <Button variant="ghost" size="sm" onClick={() => void window.open(REPO, "_blank")}>
          Website
        </Button>
      </div>
    </Dialog>
  );
}
