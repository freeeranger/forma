/** Code tab (developer handoff): clean HTML and CSS for the selection, to copy or download. */
import { useState } from "react";
import { Copy, Download } from "lucide-react";
import { exportCode, exportFramePage, frameInfo, getNode, isFrame, tokensCss, type CodeMode } from "@design/core";
import { framesBase } from "../lib/api";
import { doc } from "../state/doc";
import { useEditor } from "../state/store";
import { Code, type Lang } from "../ui/highlight";
import { Button } from "@/ui/button";
import { Segmented } from "@/ui/segmented";
import { IconButton } from "./properties/controls";
import { useChanges } from "../state/changes";

function CodeBlock({ label, code, lang }: { label: string; code: string; lang: Lang }) {
  const notify = useEditor((s) => s.notify);
  return (
    <section className="code-block flex flex-col gap-1">
      <header className="-mr-1 flex h-7 items-center justify-between">
        <h3 className="text-2xs font-semibold">{label}</h3>
        <IconButton
          label={`Copy ${label}`}
          onClick={async () => {
            await navigator.clipboard.writeText(code);
            notify(`${label} copied`);
          }}
        >
          <Copy />
        </IconButton>
      </header>
      <pre
        role="region"
        tabIndex={0}
        aria-label={`${label} code`}
        className="max-h-80 overflow-auto rounded-md bg-muted p-2.5 font-mono text-2xs/relaxed whitespace-pre outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring"
      >
        <Code code={code || "/* (none) */"} lang={lang} />
      </pre>
    </section>
  );
}

export function downloadFrame(id: string) {
  const name = frameInfo(doc, id).name;
  // Images stay relative to the design (../assets/…); a <base> makes them load from this server.
  const html = exportFramePage(doc, id, { tokens: tokensCss(doc) }).replace("<head>", `<head>\n<base href="${framesBase()}">`);
  const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name.replace(/[^\w-]+/g, "-").replace(/^-|-$/g, "") || "frame"}.html`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function CodePanel() {
  useChanges(["any"]);
  const selection = useEditor((s) => s.selection);
  const [mode, setMode] = useState<CodeMode>("classes");
  const id = selection.length === 1 && getNode(doc, selection[0])?.get("type") === "element" ? selection[0] : null;
  if (!id) {
    return (
      <p className="px-3 pt-3 text-xs text-muted-foreground">
        Select one layer or frame to see its code. Agents get the same with the export_code tool.
      </p>
    );
  }
  const { html, css } = exportCode(doc, id, mode, tokensCss(doc));
  return (
    <div className="code-panel flex flex-col gap-3 px-3 pt-3">
      <Segmented
        label="CSS style"
        value={mode}
        options={[
          { value: "classes", label: "CSS classes" },
          { value: "inline", label: "Inline styles" },
        ]}
        onChange={setMode}
      />
      <CodeBlock label="HTML" code={html} lang="html" />
      <CodeBlock label="CSS" code={css} lang="css" />
      {isFrame(getNode(doc, id)) && (
        <Button variant="outline" className="w-full" onClick={() => downloadFrame(id)}>
          <Download aria-hidden /> Download as HTML page
        </Button>
      )}
    </div>
  );
}
