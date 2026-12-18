/** A command or URL to paste elsewhere, highlighted, with a Copy button beside it. */
import { Button } from "@/ui/button";
import { cn } from "@/lib/utils";
import { Code } from "../ui/highlight";

export function CopyRow({ code, onCopy, className }: { code: string; onCopy: () => void; className?: string }) {
  return (
    <div className={cn("flex min-w-0 items-center gap-2 rounded-md bg-muted py-1 pr-1 pl-2.5", className)}>
      {/* select-all: one click selects the whole command, for copying by hand. */}
      <Code code={code} lang="shell" className="min-w-0 flex-1 font-mono text-code/relaxed wrap-anywhere select-all" />
      <Button variant="outline" size="sm" className="flex-none" onClick={onCopy}>
        Copy
      </Button>
    </div>
  );
}
