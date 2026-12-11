/** The empty canvas card, and the "connect your AI" command it shares with the Design tab. */
import { useState } from "react";
import { cn } from "@/lib/utils";
import { useEditor } from "../state";
import { Button } from "../ui/button";
import { Code } from "../ui/highlight";

function useMcpCommand() {
  const server = useEditor((s) => s.server);
  const url = server?.mcpUrl ?? `${location.origin}/mcp`;
  return `claude mcp add --transport http design ${url}`;
}

export function ConnectCard({ compact = false }: { compact?: boolean }) {
  const cmd = useMcpCommand();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(cmd);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className={cn("flex flex-col gap-1.5", compact && "mx-3 mt-4 border-t pt-3")}>
      <p className="font-semibold">Connect your AI</p>
      <p className="text-muted-foreground">
        Add this canvas to Claude Code (or any MCP client) using your own subscription:
      </p>
      <div className="flex items-center gap-2 rounded-md bg-muted py-1.5 pr-1.5 pl-2.5">
        <Code code={cmd} lang="shell" className="min-w-0 flex-1 wrap-anywhere select-all" />
        <Button variant="outline" size="sm" onClick={copy}>{copied ? "Copied" : "Copy"}</Button>
      </div>
    </div>
  );
}

export function EmptyState() {
  return (
    <div
      className="empty-state absolute top-1/2 left-1/2 w-[min(480px,calc(100%-32px))] -translate-1/2 cursor-auto rounded-xl bg-background p-6 shadow-overlay"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <h1 className="mb-1.5 text-lg font-semibold">Empty canvas</h1>
      <p className="mb-4 text-sm text-muted-foreground">
        Ask your agent to design something, for example “Design a landing page for a coffee subscription.” Frames appear here as it works.
      </p>
      <ConnectCard />
    </div>
  );
}
