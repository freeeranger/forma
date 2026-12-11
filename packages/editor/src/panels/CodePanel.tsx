/** Code tab (developer handoff): clean HTML and CSS for the selection, to copy or download. */
import { useState } from "react";
import { Copy, Download } from "lucide-react";
import { exportCode, exportFramePage, frameInfo, getNode, isFrame, tokensCss, type CodeMode } from "@design/core";
import { framesBase } from "../api";
import { doc } from "../doc";
import { useEditor } from "../state";
import { Code, type Lang } from "../ui/highlight";

function CodeBlock({ label, code, lang }: { label: string; code: string; lang: Lang }) {
  const notify = useEditor((s) => s.notify);
  return (
    <section className="code-block">
      <header>
        <h3>{label}</h3>
        <button className="icon-btn" aria-label={`Copy ${label}`} title={`Copy ${label}`} onClick={async () => {
          await navigator.clipboard.writeText(code);
          notify(`${label} copied`);
        }}>
          <Copy size={12} />
        </button>
      </header>
      <pre tabIndex={0}><Code code={code || "/* (none) */"} lang={lang} /></pre>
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
  useEditor((s) => s.version);
  const selection = useEditor((s) => s.selection);
  const [mode, setMode] = useState<CodeMode>("classes");
  const id = selection.length === 1 && getNode(doc, selection[0])?.get("type") === "element" ? selection[0] : null;
  if (!id) {
    return <p className="hint">Select one layer or frame to see its code. Agents get the same with the export_code tool.</p>;
  }
  const { html, css } = exportCode(doc, id, mode, tokensCss(doc));
  return (
    <div className="code-panel">
      <div className="panel-toolbar">
        <div className="segmented" role="radiogroup" aria-label="CSS style">
          {(["classes", "inline"] as const).map((m) => (
            <button key={m} role="radio" aria-checked={mode === m} className={mode === m ? "is-active" : ""} onClick={() => setMode(m)}>
              {m === "classes" ? "CSS classes" : "Inline styles"}
            </button>
          ))}
        </div>
      </div>
      <CodeBlock label="HTML" code={html} lang="html" />
      <CodeBlock label="CSS" code={css} lang="css" />
      {isFrame(getNode(doc, id)) && (
        <button className="btn btn-block" onClick={() => downloadFrame(id)}><Download size={14} aria-hidden /> Download as HTML page</button>
      )}
    </div>
  );
}
