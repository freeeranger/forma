/** Code tab (developer handoff): clean HTML and CSS (or Tailwind) for the selection, to copy or download. */
import { useEffect, useState } from "react";
import { Copy, Download } from "@/ui/icons";
import {
  exportCode,
  exportFramePage,
  exportTailwind,
  frameInfo,
  getNode,
  loadTailwind,
  tokensCss,
  type TailwindEngine,
  isBoard,
} from "@forma/core";
import { framesBase } from "../lib/api";
import { doc } from "../state/doc";
import { useEditor } from "../state/store";
import { Code, type Lang } from "../ui/highlight";
import { Button } from "@/ui/button";
import { Segmented } from "@/ui/segmented";
import { IconButton } from "./properties/controls";
import { saveBlob } from "./properties/export";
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
        className="max-h-80 overflow-auto rounded-md bg-muted p-2.5 font-mono text-code/relaxed whitespace-pre outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-1 focus-visible:outline-ring"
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
  const file = `${name.replace(/[^\w-]+/g, "-").replace(/^-|-$/g, "") || "frame"}.html`;
  const { notify } = useEditor.getState();
  saveBlob(new Blob([html], { type: "text/html" }), file).then(
    () => notify(`Saved ${file}`),
    (e: Error) => notify(`Couldn't save it: ${e.message}`),
  );
}

type Mode = "classes" | "inline" | "tailwind";
const MODE_KEY = "design.codeMode";
const savedMode = (): Mode => {
  const v = localStorage.getItem(MODE_KEY);
  return v === "inline" || v === "tailwind" ? v : "classes";
};

/** Tailwind for the design's tokens, loaded the first time it's wanted (the last one meanwhile). */
function useTailwind(tokens: string, wanted: boolean) {
  const [engine, setEngine] = useState<TailwindEngine | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    loadTailwind(tokens).then(
      (e) => {
        if (!live) return;
        setEngine(e);
        setFailed(false);
      },
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [tokens, wanted]);
  return { engine, failed };
}

export function CodePanel() {
  useChanges(["any"]);
  const selection = useEditor((s) => s.selection);
  const [mode, setMode] = useState<Mode>(savedMode);
  const tokens = tokensCss(doc);
  const tailwind = useTailwind(tokens, mode === "tailwind");
  const id = selection.length === 1 && getNode(doc, selection[0])?.get("type") === "element" ? selection[0] : null;
  if (!id) {
    return <p className="px-3 pt-3 text-xs text-muted-foreground">Select a layer to see its code.</p>;
  }
  const code =
    mode !== "tailwind" ? exportCode(doc, id, mode, tokens) : tailwind.engine ? exportTailwind(doc, id, tokens, tailwind.engine) : null;
  return (
    <div className="code-panel flex flex-col gap-3 px-3 pt-3">
      <Segmented
        label="Code style"
        value={mode}
        options={[
          { value: "classes", label: "CSS" },
          { value: "inline", label: "Inline" },
          { value: "tailwind", label: "Tailwind" },
        ]}
        onChange={(m) => {
          setMode(m);
          localStorage.setItem(MODE_KEY, m);
        }}
      />
      {code && (
        <>
          <CodeBlock label="HTML" code={code.html} lang="html" />
          <CodeBlock label="CSS" code={code.css} lang="css" />
        </>
      )}
      {!code && tailwind.failed && <p className="text-xs text-muted-foreground">Couldn't load Tailwind.</p>}
      {isBoard(getNode(doc, id)) && (
        <Button variant="outline" className="w-full" onClick={() => downloadFrame(id)}>
          <Download aria-hidden /> Download as HTML page
        </Button>
      )}
    </div>
  );
}
